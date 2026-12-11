// "Break a lock" trial on the coming-soon page. Loaded only after the visitor clicks (dynamic import from main.ts),
// so pq-miner, its workers and its WebAssembly are never part of the first load.
//
// The trial lock is derived exactly like a real lock (SPEC 5: root = H(TAG_ROOT, chainId, collection, miner, level,
// serial, counter), curve y² = x³ − 3x + b over the level's prime, G and P by hash-to-curve, the first counter whose
// curve has a prime order that passes every contract check), but from a random value made in the browser instead
// of a wallet and a deployment, and at a level below the ones that mint. Nothing is stored (MemoryStorage) and
// nothing is sent: the only requests are the miner's own worker script and wasm file.
import { instanceOf, MemoryStorage, MinerClient, verifyLock, verifySolution, type EngineName, type LockParams, type SearchProgress, type SolveProgress } from 'pq-miner';

/** Trial size. Expected rho work sqrt(π·2^56/4) ≈ 2.4 × 10^8 curve operations: a few seconds on a laptop's cores. */
export const TRIAL_BITS = 56;
export const SEED_BYTES = 40;

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** Lock parameters from a random seed: two 20-byte values stand in for the collection and the miner. */
export function trialParams(seed: Uint8Array, level: number = TRIAL_BITS): LockParams {
  if (seed.length !== SEED_BYTES) throw new Error(`seed must be ${SEED_BYTES} bytes`);
  return { chainId: 0, collection: '0x' + hex(seed.subarray(0, 20)), miner: '0x' + hex(seed.subarray(20, 40)), level, serial: 0 };
}

export function randomSeed(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(SEED_BYTES));
}

export interface Checked {
  p: bigint; gx: bigint; gy: bigint; px: bigint; py: bigint; n: bigint; k: bigint; counter: bigint;
}

/**
 * Independent check of a solution, in this thread, with BigInt: the full contract mirror (verifyLock: curve, order,
 * k·G = P) and the rho instance check (verifySolution). Throws unless both pass.
 */
export function checkTrial(params: LockParams, counter: bigint, n: bigint, k: bigint): Checked {
  const v = verifyLock({ ...params, counter }, n, k);
  if (v.error || !v.lock) throw new Error(`solution check failed (${v.error}: ${v.detail})`);
  const inst = instanceOf(v.lock, n);
  if (!verifySolution(inst, k)) throw new Error('solution check failed (k·G ≠ P)');
  return { p: v.lock.p, gx: v.lock.gx, gy: v.lock.gy, px: v.lock.px, py: v.lock.py, n, k, counter };
}

export interface TrialResult extends Checked {
  bits: number;
  ops: number; // rho curve operations
  rhoMs: number; // time the rho workers ran
  activeMs: number; // wall clock from click to verified result, without time the tab was hidden
  rate: number; // curve operations per second during rho
  engine: EngineName | null;
}

export type TrialEvent =
  | { kind: 'search'; tried: number; elapsedMs: number }
  | { kind: 'solve'; ops: number; expected: number; rate: number; elapsedMs: number }
  | { kind: 'engine'; engine: EngineName; reason?: string };

export class TrialCancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

export class Trial {
  readonly params: LockParams;
  private client: MinerClient | null = null;
  private jobId: string | null = null;
  private engine: EngineName | null = null;
  private done = false;
  private reject: ((e: Error) => void) | null = null;
  private activeMs = 0;
  private since = 0; // performance.now() when the current active stretch began, 0 while paused
  private paused = false;

  constructor(
    seed: Uint8Array,
    private readonly opts: { level?: number; threads?: number; onEvent?: (e: TrialEvent) => void } = {},
  ) {
    this.params = trialParams(seed, opts.level ?? TRIAL_BITS);
  }

  /** Wall-clock time the trial has been running (excluding pauses). */
  elapsedMs(): number {
    return this.activeMs + (this.since ? performance.now() - this.since : 0);
  }

  run(): Promise<TrialResult> {
    this.since = performance.now();
    return new Promise<TrialResult>((resolve, reject) => {
      this.reject = reject;
      const fail = (e: unknown) => this.finish(() => reject(e instanceof Error ? e : new Error(String(e))));
      try {
        const client = new MinerClient({ storage: new MemoryStorage(), engine: 'auto', threads: this.opts.threads, checkpointMs: 3_600_000 });
        this.client = client;
        const emit = this.opts.onEvent ?? (() => {});
        client.on('engine', (e) => {
          this.engine = e.engine;
          emit({ kind: 'engine', engine: e.engine, reason: e.reason });
        });
        client.on('progress', (e: SearchProgress | SolveProgress) => {
          if (this.done) return;
          if (e.phase === 'search') emit({ kind: 'search', tried: e.tried, elapsedMs: this.elapsedMs() });
          else emit({ kind: 'solve', ops: e.ops, expected: e.expected, rate: e.rate, elapsedMs: this.elapsedMs() });
        });
        client.on('error', (e) => fail(new Error(e.error)));
        client.on('solved', ({ solution }) => {
          try {
            const checked = checkTrial(this.params, BigInt(solution.counter), BigInt(solution.n), BigInt(solution.k));
            const activeMs = this.elapsedMs();
            const result: TrialResult = {
              ...checked, bits: this.params.level, ops: solution.ops, rhoMs: solution.elapsedMs, activeMs,
              rate: solution.elapsedMs > 0 ? solution.ops / (solution.elapsedMs / 1000) : 0, engine: this.engine,
            };
            this.finish(() => resolve(result));
          } catch (e) {
            fail(e);
          }
        });
        client
          .init()
          .then(() => client.addJob(this.params))
          .then((job) => {
            this.jobId = job.id;
            if (this.paused) void client.pause(job.id, { keepQueued: false }).catch(() => {});
          })
          .catch(fail);
      } catch (e) {
        fail(e);
      }
    });
  }

  /** Stop the workers while the tab is hidden; the clock stops too. */
  pause(): void {
    if (this.done || this.paused) return;
    this.paused = true;
    if (this.since) this.activeMs += performance.now() - this.since;
    this.since = 0;
    if (this.client && this.jobId) void this.client.pause(this.jobId).catch(() => {});
  }

  resume(): void {
    if (this.done || !this.paused) return;
    this.paused = false;
    this.since = performance.now();
    if (this.client && this.jobId) void this.client.resume(this.jobId).catch(() => {});
  }

  cancel(): void {
    if (this.done) return;
    const reject = this.reject;
    this.finish(() => reject?.(new TrialCancelled()));
  }

  private finish(settle: () => void): void {
    if (this.done) return;
    this.done = true;
    if (this.since) this.activeMs += performance.now() - this.since;
    this.since = 0;
    try {
      this.client?.kill(); // terminate every worker; nothing is kept
    } catch {
      /* already gone */
    }
    this.client = null;
    settle();
  }
}
