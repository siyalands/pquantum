// A pool of public JSON-RPC endpoints with health tracking and automatic failover, for reads only (transactions are
// signed and sent by the visitor's wallet through the wallet's own RPC).
//
// Each request goes to the best available endpoint (lowest recent latency, not cooling down). It moves on to the
// next endpoint, without the caller noticing, on: timeout (hung connection), network/CORS failure, HTTP 429/5xx/4xx,
// a body that is not JSON-RPC, a JSON-RPC error that is not deterministic (rate limit, range limit, missing state,
// internal error), a wrong chain id (checked once per endpoint before first use), or a result the caller's validator
// rejects (e.g. a block height more than a few blocks behind the best one seen). Execution reverts are deterministic
// and returned at once. A failing endpoint cools down with exponential backoff (honouring Retry-After). While the
// page is visible, one idle endpoint is probed every two minutes so the ranking follows reality.

export interface PoolEndpoint {
  url: string;
  operator?: string;
  logRange: number;
}

export interface EndpointHealth extends PoolEndpoint {
  latency: number; // EWMA of successful request latency, ms
  failures: number; // consecutive failures
  cooldownUntil: number;
  chainOk: boolean | undefined;
  dead: boolean; // wrong chain: never used again
  height: number; // last block height seen from it
  requests: number;
  lastUsed: number;
  lastError?: string;
}

export interface RpcBody {
  method: string;
  params?: unknown[] | readonly unknown[];
}

export interface RequestOptions {
  /** Only endpoints passing this filter are used (e.g. log-capable ones). */
  only?: (e: EndpointHealth) => boolean;
  /** Throw to reject a result and fail over (the endpoint is cooled down as stale). */
  validate?: (result: unknown, e: EndpointHealth) => void;
  timeoutMs?: number;
}

export class RpcError extends Error {
  code: number;
  data?: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}
export class StaleResultError extends Error {}
export class AllEndpointsFailedError extends Error {
  causes: string[];
  constructor(causes: string[]) {
    super(`HTTP request failed on every RPC endpoint (${causes.length} tried): ${causes.slice(0, 3).join('; ')}`);
    this.causes = causes;
  }
}

type Fetch = typeof fetch;

export interface PoolOptions {
  chainId: number;
  endpoints: PoolEndpoint[];
  fetch?: Fetch;
  now?: () => number;
  timeoutMs?: number;
  heavyTimeoutMs?: number;
  maxLag?: number;
  /** Ask the next endpoint too when one has not answered after this long (doubled for eth_call/getLogs/estimateGas). */
  hedgeMs?: number;
  /** Persist the per-session chain-id verification (sessionStorage) so reloads skip it. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

/** Errors that would be the same on every node: return them, do not fail over. */
export function isDeterministic(code: number, message: string): boolean {
  if (code === 3) return true; // execution reverted (with data)
  if (/execution reverted|revert|invalid opcode|out of gas|insufficient funds|nonce too low|intrinsic gas/i.test(message)) return true;
  return false;
}

const HEAVY = new Set(['eth_call', 'eth_getLogs', 'eth_estimateGas']);
const BASE_COOLDOWN = { rate: 30_000, timeout: 10_000, other: 15_000, stale: 60_000 };
const MAX_COOLDOWN = 5 * 60_000;

export class RpcPool {
  readonly chainId: number;
  readonly endpoints: EndpointHealth[];
  maxHeight = 0;
  private fetch: Fetch;
  private now: () => number;
  private timeoutMs: number;
  private heavyTimeoutMs: number;
  private maxLag: number;
  private hedgeMs: number;
  private storage: PoolOptions['storage'];
  private id = 1;
  private chainChecks = new Map<string, Promise<boolean>>();
  private listeners = new Set<() => void>();

  constructor(o: PoolOptions) {
    this.chainId = o.chainId;
    this.fetch = o.fetch ?? ((...a) => fetch(...a));
    this.now = o.now ?? (() => Date.now());
    this.timeoutMs = o.timeoutMs ?? 4_000;
    this.heavyTimeoutMs = o.heavyTimeoutMs ?? 8_000;
    this.maxLag = o.maxLag ?? 3;
    this.hedgeMs = o.hedgeMs ?? 1_500;
    this.storage = o.storage;
    this.endpoints = o.endpoints.map((e, i) => ({
      ...e,
      latency: 300 + i * 50, // prior: keep the configured order until measured
      failures: 0,
      cooldownUntil: 0,
      chainOk: this.storage?.getItem(this.key(e.url)) === '1' ? true : undefined,
      dead: false,
      height: 0,
      requests: 0,
      lastUsed: 0,
    }));
  }

  private key(url: string) {
    return `pq.rpc.ok.${this.chainId}.${url}`;
  }

  subscribe(f: () => void) {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  private changed() {
    for (const f of this.listeners) f();
  }

  /** Endpoints in the order they would be tried now. */
  ranked(only?: (e: EndpointHealth) => boolean): EndpointHealth[] {
    const t = this.now();
    const live = this.endpoints.filter((e) => !e.dead && (!only || only(e)));
    const ready = live.filter((e) => e.cooldownUntil <= t).sort((a, b) => a.latency - b.latency);
    // If everything is cooling down, still try the one that recovers first (never hammer the rest).
    const cooling = live.filter((e) => e.cooldownUntil > t).sort((a, b) => a.cooldownUntil - b.cooldownUntil);
    return ready.length ? ready : cooling.slice(0, 1);
  }

  /** A block height seen from a trusted source (e.g. the wallet); later results far below it count as stale. */
  noteHeight(h: number) {
    if (h > this.maxHeight) this.maxHeight = h;
  }

  /** Throws StaleResultError when a height is more than maxLag blocks behind the best seen. */
  checkHeight(h: number, e?: EndpointHealth) {
    if (e) e.height = h;
    if (this.maxHeight && h < this.maxHeight - this.maxLag) throw new StaleResultError(`block ${h} is ${this.maxHeight - h} behind ${this.maxHeight}`);
    this.noteHeight(h);
  }

  private penalize(e: EndpointHealth, kind: keyof typeof BASE_COOLDOWN, msg: string, retryAfterMs?: number) {
    e.failures++;
    e.lastError = msg;
    const backoff = Math.min(MAX_COOLDOWN, BASE_COOLDOWN[kind] * 2 ** Math.min(6, e.failures - 1));
    e.cooldownUntil = this.now() + Math.max(backoff, retryAfterMs ?? 0);
    e.latency = Math.max(e.latency, 1_000) * 1.5;
    this.changed();
  }

  private async raw(e: EndpointHealth, body: RpcBody, timeoutMs: number): Promise<{ result: unknown; ms: number }> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const t0 = this.now();
    let res: Response;
    try {
      res = await this.fetch(e.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: this.id++, method: body.method, params: body.params ?? [] }),
        signal: ctl.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      });
    } catch (err) {
      throw Object.assign(new Error(ctl.signal.aborted ? `timeout after ${timeoutMs} ms` : `network error: ${(err as Error).message}`), { kind: ctl.signal.aborted ? 'timeout' : 'other' });
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after'));
      throw Object.assign(new Error('HTTP 429 rate limited'), { kind: 'rate', retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined });
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw Object.assign(new Error(`HTTP ${res.status}: not JSON`), { kind: 'other' });
    }
    const j = json as { result?: unknown; error?: { code?: number; message?: string; data?: unknown } } | null;
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw Object.assign(new Error(`HTTP ${res.status}: malformed JSON-RPC response`), { kind: 'other' });
    if (j.error) {
      const code = Number(j.error.code ?? 0);
      const message = String(j.error.message ?? 'RPC error');
      if (isDeterministic(code, message)) throw new RpcError(code, message, j.error.data);
      throw Object.assign(new Error(`RPC ${code}: ${message}`), { kind: /rate|limit|too many|exceed/i.test(message) || code === -32005 || code === -32029 ? 'rate' : 'other' });
    }
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { kind: 'other' });
    if (!('result' in j)) throw Object.assign(new Error('malformed JSON-RPC response (no result)'), { kind: 'other' });
    return { result: j.result, ms: this.now() - t0 };
  }

  private verifyChain(e: EndpointHealth): Promise<boolean> {
    if (e.chainOk !== undefined) return Promise.resolve(e.chainOk);
    let p = this.chainChecks.get(e.url);
    if (!p) {
      p = this.raw(e, { method: 'eth_chainId' }, this.timeoutMs)
        .then(({ result }) => {
          const ok = typeof result === 'string' && Number(result) === this.chainId;
          e.chainOk = ok;
          if (!ok) {
            e.dead = true;
            e.lastError = `wrong chain id ${String(result)}`;
            this.changed();
          } else this.storage?.setItem(this.key(e.url), '1');
          return ok;
        })
        .finally(() => this.chainChecks.delete(e.url));
      this.chainChecks.set(e.url, p);
    }
    return p;
  }

  /** One attempt on one endpoint; non-deterministic failures cool the endpoint down and are rethrown. */
  private async attempt(e: EndpointHealth, body: RpcBody, timeoutMs: number, o: RequestOptions): Promise<unknown> {
    try {
      if (!(await this.verifyChain(e))) throw Object.assign(new Error('wrong chain id'), { kind: 'dead' });
      const { result, ms } = await this.raw(e, body, timeoutMs);
      if (body.method === 'eth_blockNumber' && typeof result === 'string') this.checkHeight(Number(result), e);
      o.validate?.(result, e);
      e.latency = e.requests === 0 ? ms : e.latency * 0.7 + ms * 0.3;
      e.failures = 0;
      e.requests++;
      e.lastUsed = this.now();
      e.lastError = undefined;
      return result;
    } catch (err) {
      if (err instanceof RpcError) {
        e.failures = 0;
        throw err; // deterministic: same answer everywhere
      }
      const x = err as Error & { kind?: keyof typeof BASE_COOLDOWN | 'dead'; retryAfterMs?: number };
      if (x.kind !== 'dead') this.penalize(e, err instanceof StaleResultError ? 'stale' : (x.kind ?? 'other'), x.message, x.retryAfterMs);
      throw Object.assign(new Error(`${new URL(e.url).host}: ${x.message}`), { cause: err });
    }
  }

  /**
   * Sends a read to the best endpoint. Fails over on any non-deterministic failure, and hedges: if the endpoint has
   * not answered after `hedgeMs` (a hung or very slow connection), the next endpoint is asked as well and the first
   * good answer wins, so a stalled endpoint costs at most a second or two, never the full timeout.
   */
  request(body: RpcBody, o: RequestOptions = {}): Promise<unknown> {
    const causes: string[] = [];
    const tried = new Set<string>();
    const heavy = HEAVY.has(body.method);
    const timeoutMs = o.timeoutMs ?? (heavy ? this.heavyTimeoutMs : this.timeoutMs);
    return new Promise((resolve, reject) => {
      let inflight = 0;
      let done = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (f: () => void) => {
        done = true;
        clearTimeout(timer);
        f();
      };
      const launch = () => {
        if (done) return;
        const e = this.ranked(o.only).find((x) => !tried.has(x.url));
        if (!e) {
          if (inflight === 0) finish(() => reject(new AllEndpointsFailedError(causes.length ? causes : ['no endpoint available'])));
          return;
        }
        tried.add(e.url);
        inflight++;
        clearTimeout(timer);
        // hedge after ~4x this endpoint's usual latency, within [hedgeMs/2, hedgeMs] (doubled for heavy calls)
        const cap = heavy ? this.hedgeMs * 2 : this.hedgeMs;
        const hedgeMs = Math.min(cap, Math.max(this.hedgeMs / 2, e.latency * 4));
        timer = setTimeout(() => {
          if (done) return;
          e.latency = Math.max(e.latency, hedgeMs * 2); // rank it down at once; the timeout will cool it down
          launch();
        }, hedgeMs);
        this.attempt(e, body, timeoutMs, o).then(
          (r) => {
            inflight--;
            if (!done) finish(() => resolve(r));
          },
          (err) => {
            inflight--;
            if (done) return;
            if (err instanceof RpcError) return finish(() => reject(err));
            causes.push((err as Error).message);
            launch();
          },
        );
      };
      launch();
    });
  }

  /** Probe the endpoint that has gone longest without use (keeps the ranking honest). One request. */
  async probe(): Promise<void> {
    const t = this.now();
    const idle = this.endpoints
      .filter((e) => !e.dead && e.cooldownUntil <= t)
      .sort((a, b) => a.lastUsed - b.lastUsed)[0];
    if (!idle) return;
    await this.request({ method: 'eth_blockNumber' }, { only: (e) => e === idle }).catch(() => undefined);
  }

  /** Probe every two minutes while the page is visible. Returns a stop function. */
  startProbing(intervalMs = 120_000): () => void {
    if (typeof document === 'undefined') return () => undefined;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void this.probe();
    }, intervalMs);
    return () => clearInterval(id);
  }
}
