// High-level job API for the site: queue locks, find their prime-order curve, solve them,
// persist everything (IndexedDB in the browser), and hand back verified mint calldata.
//
//   const client = new MinerClient({ storage: new IndexedDbStorage() });
//   await client.init();                       // restores jobs and solutions, resumes running jobs
//   client.on('progress', (e) => ...);
//   client.on('solved', ({ solution }) => ...);
//   await client.addJob({ chainId, collection, miner, level, serial });
//
// Job life cycle: queued -> searching (curve search, SPEC 6/18.2) -> solving (rho, SPEC 7)
// -> solved (a Solution is stored). pause() / resume() / remove() at any point; a page reload
// resumes from the last checkpoint. Every solution is re-verified with the BigInt mirror of
// the contract check (verifyLock) before it is stored or emitted.

import { deriveLock, verifyLock, orderProblem, instanceOf, primeOf, addressToBig, hex32, toHex, expectedCounters, LockError } from './lock.js';
import { encodeMint } from './calldata.js';
import { Miner, WorkerLane, defaultWorkerFactory, STATE_FORMAT, STATE_VERSION } from './miner.js';
import { instanceToJSON } from './curve.js';
import { makeSpec, expectedWork } from './spec.js';
import { remainingWork } from './policy.js';
import { defaultStorage } from './storage.js';
import { loadWasmModule } from './engines/wasm-engine.js';
import { WebGpuEngine, getGpuDevice, gpuCrossCheck } from './engines/webgpu-engine.js';
import { hasWebAssembly, hasWebGpu, hardwareThreads } from './env.js';
import { toBig, bitLength } from './bigint.js';

export const JOB_STATUSES = ['queued', 'searching', 'solving', 'paused', 'solved', 'error'];
const ACTIVE = new Set(['searching', 'solving']);

/** Canonical job id: `${chainId}:${collection}:${miner}:${level}:${serial}` (lower-case addresses). */
export function jobIdOf({ chainId, collection, miner, level, serial }) {
  return `${toBig(chainId)}:${String(collection).toLowerCase()}:${String(miner).toLowerCase()}:${Number(level)}:${toBig(serial)}`;
}

function normalizeParams(p) {
  const params = {
    chainId: toBig(p.chainId).toString(),
    collection: String(p.collection).toLowerCase(),
    miner: String(p.miner).toLowerCase(),
    level: Number(p.level),
    serial: toBig(p.serial ?? 0).toString(),
  };
  addressToBig(params.collection);
  addressToBig(params.miner);
  primeOf(params.level); // throws BadLevel
  if (toBig(params.serial) < 0n || toBig(params.serial) >= 1n << 64n) throw new Error('serial does not fit uint64');
  return params;
}

const pad = (i) => String(i).padStart(8, '0');

export class MinerClient {
  /**
   * @param {object} opts
   *   storage        MinerStorage (default: IndexedDB in browsers, memory in Node)
   *   engine         'auto' (default) | 'wasm' | 'js' | 'webgpu' | 'hybrid'
   *   threads        CPU workers for solving (default navigator.hardwareConcurrency)
   *   searchThreads  workers for the curve search (default min(threads, 4))
   *   walksPerThread rho walks per CPU worker (default 512; 8 for js)
   *   checkpointMs   how often running jobs are saved (default 15000)
   *   concurrency    jobs that run at the same time (default 1; the rest wait in the queue)
   *   autoStart      start queued jobs automatically (default true)
   *   gpu            { minBits = 62, walks = 65536, M = 16, crossCheck = true }
   *   maxBabyLog2    BSGS baby-step table size, log2 (default 21 = 32 MB per search worker)
   *   wasmModule     WebAssembly.Module, bytes or URL of pq_rho.wasm (default: next to the sources)
   *   createWorker, createGpuEngine   factories (tests, custom bundling)
   */
  constructor(opts = {}) {
    const threads = opts.threads ?? hardwareThreads();
    this.opts = {
      engine: 'auto', threads, searchThreads: Math.max(1, Math.min(threads, 4)), checkpointMs: 15000, concurrency: 1,
      autoStart: true, maxBabyLog2: 21, ...opts, gpu: { minBits: 62, walks: 65536, M: 16, crossCheck: true, ...(opts.gpu ?? {}) },
    };
    this.storage = opts.storage ?? defaultStorage();
    this.jobsById = new Map();
    this.solutionsById = new Map();
    this.running = new Map(); // id -> control
    this.listeners = new Map();
    this.dead = false;
    this.ready = null;
  }

  // ---------------------------------------------------------------- events

  /** Subscribe: 'job' (status change), 'progress', 'solved', 'error', 'engine'. Returns an unsubscribe function. */
  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }
  emit(event, payload) {
    for (const fn of this.listeners.get(event) ?? []) {
      try { fn(payload); } catch (e) { console.error(e); }
    }
  }

  // ---------------------------------------------------------------- lifecycle

  /** Load jobs and solutions; jobs that were running when the page closed are queued again. */
  init() {
    this.ready ??= (async () => {
      if (hasWebAssembly() && this.opts.engine !== 'js') this.wasmModule = await loadWasmModule(this.opts.wasmModule);
      for (const [, s] of await this.storage.list('solutions')) this.solutionsById.set(s.id, s);
      for (const [, j] of await this.storage.list('jobs')) {
        if (ACTIVE.has(j.status)) j.status = 'queued';
        this.jobsById.set(j.id, j);
      }
      if (this.opts.autoStart) this.pump();
    })();
    return this.ready;
  }

  /** Pause running jobs (saving them) and stop scheduling. */
  async close() {
    await this.init();
    this.closing = true;
    const ids = [...this.running.keys()];
    await Promise.all(ids.map((id) => this.pause(id, { keepQueued: true })));
    this.dead = true;
  }

  /** Terminate everything immediately WITHOUT saving (what a crashed or closed tab does). */
  kill() {
    this.dead = true;
    for (const ctl of this.running.values()) {
      ctl.stop = true;
      ctl.killed = true;
      ctl.miner?.kill();
      for (const l of ctl.pool ?? []) l.terminate();
    }
    this.running.clear();
  }

  // ---------------------------------------------------------------- jobs

  /** Queue a lock. Returns the job (an existing job with the same id is returned as is). */
  async addJob(params, { start = true } = {}) {
    await this.init();
    const p = normalizeParams(params);
    const id = jobIdOf(p);
    const have = this.jobsById.get(id);
    if (have) return { ...have };
    const now = Date.now();
    const job = {
      id, params: p, status: start ? 'queued' : 'paused', createdAt: now, updatedAt: now, error: null,
      search: { next: '0', tried: 0, counted: 0, ops: 0, ms: 0 }, lock: null, rho: null, solutionId: null,
    };
    this.jobsById.set(id, job);
    await this.save(job);
    this.emit('job', { job: { ...job } });
    this.pump();
    return { ...job };
  }

  getJob(id) {
    const j = this.jobsById.get(id);
    return j ? structuredClone(j) : undefined;
  }

  /** All jobs, oldest first. */
  listJobs() {
    return [...this.jobsById.values()].sort((a, b) => a.createdAt - b.createdAt).map((j) => structuredClone(j));
  }

  /** Pause a queued or running job; a running job is checkpointed first. */
  async pause(id, { keepQueued = false } = {}) {
    await this.init();
    const job = this.jobsById.get(id);
    if (!job) throw new Error('no such job ' + id);
    const ctl = this.running.get(id);
    if (ctl) {
      ctl.stop = true;
      ctl.pauseTo = keepQueued ? 'queued' : 'paused';
      ctl.miner?.stop();
      await ctl.done;
    } else if (job.status === 'queued' && !keepQueued) {
      this.setStatus(job, 'paused');
      await this.save(job);
    }
    return this.getJob(id);
  }

  /** Queue a paused (or failed) job again. */
  async resume(id) {
    await this.init();
    const job = this.jobsById.get(id);
    if (!job) throw new Error('no such job ' + id);
    if (job.status === 'paused' || job.status === 'error') {
      job.error = null;
      this.setStatus(job, 'queued');
      await this.save(job);
      this.pump();
    }
    return this.getJob(id);
  }

  /** Delete a job and its saved progress. Its solution, if any, is kept. */
  async remove(id) {
    await this.init();
    const ctl = this.running.get(id);
    if (ctl) {
      ctl.stop = true;
      ctl.killed = true;
      ctl.miner?.kill();
      for (const l of ctl.pool ?? []) l.terminate();
      await ctl.done;
    }
    const job = this.jobsById.get(id);
    this.jobsById.delete(id);
    if (job?.lock) await this.storage.deletePrefix('dps', job.lock.root + ':');
    await this.storage.delete('jobs', id);
  }

  // ---------------------------------------------------------------- solutions

  /** Finished solutions (submitted ones too, flagged), oldest first. */
  listSolutions({ includeSubmitted = true } = {}) {
    return [...this.solutionsById.values()].filter((s) => includeSubmitted || !s.submitted).sort((a, b) => a.createdAt - b.createdAt).map((s) => structuredClone(s));
  }
  getSolution(id) {
    const s = this.solutionsById.get(id);
    return s ? structuredClone(s) : undefined;
  }
  /** Record that a solution's mint was mined on chain. The record is kept. */
  async markSubmitted(id, { txHash = null } = {}) {
    await this.init();
    const s = this.solutionsById.get(id);
    if (!s) throw new Error('no such solution ' + id);
    s.submitted = true;
    s.txHash = txHash;
    s.submittedAt = Date.now();
    await this.storage.put('solutions', id, s);
    return structuredClone(s);
  }
  async removeSolution(id) {
    this.solutionsById.delete(id);
    await this.storage.delete('solutions', id);
  }

  /** Serials already used by local jobs or solutions for (chainId, collection, miner). */
  takenSerials({ chainId, collection, miner }) {
    const key = `${toBig(chainId)}:${String(collection).toLowerCase()}:${String(miner).toLowerCase()}:`;
    const out = new Set();
    for (const j of this.jobsById.values()) if (j.id.startsWith(key)) out.add(BigInt(j.params.serial));
    for (const s of this.solutionsById.values()) if (s.jobId.startsWith(key)) out.add(BigInt(s.serial));
    return [...out].sort((a, b) => (a < b ? -1 : 1));
  }

  // ---------------------------------------------------------------- internals

  setStatus(job, status) {
    job.status = status;
    job.updatedAt = Date.now();
    this.emit('job', { job: structuredClone(job) });
  }

  async save(job) {
    if (this.dead) return;
    await this.storage.put('jobs', job.id, job);
  }

  pump() {
    if (this.dead || this.closing || (!this.opts.autoStart && !this.manualPump)) return;
    const queued = [...this.jobsById.values()].filter((j) => j.status === 'queued' && !this.running.has(j.id)).sort((a, b) => a.createdAt - b.createdAt);
    while (this.running.size < this.opts.concurrency && queued.length) {
      const job = queued.shift();
      const ctl = { stop: false, killed: false, pauseTo: 'paused', miner: null, pool: null };
      this.running.set(job.id, ctl);
      ctl.done = this.runJob(job, ctl)
        .catch(async (e) => {
          if (ctl.killed) return;
          job.error = String(e?.message ?? e);
          this.setStatus(job, 'error');
          await this.save(job);
          this.emit('error', { jobId: job.id, error: job.error });
        })
        .finally(() => {
          if (this.running.get(job.id) === ctl) this.running.delete(job.id);
          if (!this.dead) this.pump();
        });
    }
  }

  /** Start queued jobs when autoStart is false. */
  start() {
    this.manualPump = true;
    this.pump();
  }

  async runJob(job, ctl) {
    if (!job.lock) {
      this.setStatus(job, 'searching');
      await this.save(job);
      const found = await this.search(job, ctl);
      if (ctl.killed) return;
      if (!found) return this.stopped(job, ctl);
    }
    this.setStatus(job, 'solving');
    await this.save(job);
    await this.solve(job, ctl);
  }

  async stopped(job, ctl) {
    if (ctl.killed) return;
    this.setStatus(job, ctl.pauseTo);
    await this.save(job);
  }

  // ---------------- curve search (parallel over counters, smallest valid counter wins)

  async search(job, ctl) {
    const o = this.opts;
    const level = job.params.level;
    const engine = o.engine === 'js' || !this.wasmModule ? 'js' : 'wasm';
    const lanes = await Promise.all(Array.from({ length: o.searchThreads }, async () => new WorkerLane(await (o.createWorker ?? defaultWorkerFactory)())));
    ctl.pool = lanes;
    if (ctl.killed) { lanes.forEach((l) => l.terminate()); return null; }
    const s = job.search;
    let next = BigInt(s.next), frontier = next, best = null, bestN = null;
    const done = new Map();
    const t0 = performance.now(), ms0 = s.ms;
    let lastSave = performance.now();
    const expected = expectedCounters(level);
    const progress = () => {
      const elapsed = (performance.now() - t0) / 1000;
      const rate = elapsed > 0 ? (s.tried - tried0) / elapsed : 0;
      this.emit('progress', {
        jobId: job.id, phase: 'search', counter: frontier.toString(), tried: s.tried, counted: s.counted, ops: s.ops,
        expectedTried: expected, rate, etaSeconds: rate > 0 ? Math.max(1, expected - s.tried) / rate : null, elapsedMs: s.ms,
      });
    };
    const tried0 = s.tried;
    const worker = async (lane) => {
      while (!ctl.stop) {
        if (best !== null && next > best) return;
        const c = next++;
        const r = await lane.call({
          type: 'counter', engine, wasmModule: this.wasmModule, maxBabyLog2: o.maxBabyLog2,
          params: { ...job.params, counter: c.toString() },
        });
        s.tried++;
        if (r.ops) s.counted++;
        s.ops += r.ops;
        done.set(c, r);
        if (r.good && (best === null || c < best)) { best = c; bestN = BigInt(r.n); }
        while (done.has(frontier) && !done.get(frontier).good) done.delete(frontier++);
        s.next = frontier.toString();
        s.ms = ms0 + (performance.now() - t0);
        progress();
        if (performance.now() - lastSave > o.checkpointMs) { lastSave = performance.now(); await this.save(job); }
      }
    };
    try {
      await Promise.all(lanes.map((l) => worker(l).catch((e) => { if (!ctl.killed) throw e; })));
    } finally {
      lanes.forEach((l) => l.terminate());
      ctl.pool = null;
    }
    if (ctl.killed) return null;
    if (best === null || frontier !== best) { await this.save(job); return null; } // paused before the smallest valid counter was certain
    // re-check the order proof with the BigInt reference before committing to this curve
    const params = { ...job.params, counter: best.toString() };
    const lock = deriveLock(params);
    const why = orderProblem(lock, bestN);
    if (why) throw new Error(`curve search returned a counter the contract would reject (${why})`);
    job.lock = {
      counter: best.toString(), n: toHex(bestN), root: hex32(lock.root),
      p: toHex(lock.p), a: toHex(lock.a), b: toHex(lock.b), gx: toHex(lock.gx), gy: toHex(lock.gy), px: toHex(lock.px), py: toHex(lock.py),
    };
    s.next = best.toString();
    await this.save(job);
    this.emit('progress', { jobId: job.id, phase: 'search', done: true, counter: best.toString(), tried: s.tried, counted: s.counted, ops: s.ops, elapsedMs: s.ms });
    return job.lock;
  }

  // ---------------- engine choice

  /** Resolve engine 'auto' for an instance: WebGPU (cross-checked) + wasm workers when available and worth it, else wasm, else js. */
  async planEngine(inst, job) {
    const o = this.opts;
    if (o.engine !== 'auto') return { engine: o.engine };
    if (!hasWebAssembly() || !this.wasmModule) return { engine: 'js', reason: 'no WebAssembly' };
    const bits = bitLength(inst.p);
    if (!(hasWebGpu() || o.createGpuEngine) || bits < o.gpu.minBits) return { engine: 'wasm', reason: hasWebGpu() ? `level below gpu.minBits (${o.gpu.minBits})` : 'no WebGPU' };
    const spec = makeSpec(inst, { dpBits: 14, walks: 1 });
    const why = WebGpuEngine.unsupported(spec);
    if (why) return { engine: 'wasm', reason: why };
    if (o.createGpuEngine) return { engine: 'hybrid', reason: 'custom GPU engine' };
    try {
      this.gpuDevice ??= await getGpuDevice();
      if (o.gpu.crossCheck) {
        const chk = await gpuCrossCheck(spec, { device: this.gpuDevice, M: o.gpu.M, wasmModule: this.wasmModule });
        if (!chk.ok) return { engine: 'wasm', reason: 'GPU cross-check failed: ' + chk.detail };
      }
      return { engine: 'hybrid', reason: 'WebGPU passed the cross-check' };
    } catch (e) {
      return { engine: 'wasm', reason: 'WebGPU unavailable: ' + (e?.message ?? e) };
    }
  }

  // ---------------- solve

  async loadRhoState(job, inst) {
    const r = job.rho;
    if (!r) return undefined;
    const dps = [];
    for (const [key, chunk] of await this.storage.list('dps', job.lock.root + ':')) {
      const seq = Number(key.slice(key.lastIndexOf(':') + 1));
      if (seq < r.chunks) for (const d of chunk.dps) dps.push(d); // no spread: chunks hold 10^5+ entries
    }
    return { format: STATE_FORMAT, version: STATE_VERSION, instance: instanceToJSON(inst), dpBits: r.dpBits, ops: r.ops, elapsedMs: r.elapsedMs, dps, walks: r.walks };
  }

  async checkpoint(job, miner) {
    if (this.dead || !miner.spec) return;
    const r = job.rho ?? { dpCount: 0, chunks: 0 };
    const snap = await miner.snapshot({ dpsFrom: r.dpCount });
    if (this.dead) return;
    let chunks = r.chunks;
    if (snap.dps.length) {
      await this.storage.put('dps', `${job.lock.root}:${pad(chunks)}`, { dps: snap.dps });
      chunks++;
    }
    job.rho = { dpBits: snap.dpBits, ops: snap.ops, elapsedMs: snap.elapsedMs, walks: snap.walks, dpCount: snap.dpCount, chunks };
    await this.save(job);
  }

  async solve(job, ctl) {
    const o = this.opts;
    const params = { ...job.params, counter: job.lock.counter };
    const n = BigInt(job.lock.n);
    const lock = deriveLock(params);
    if (hex32(lock.root) !== job.lock.root) throw new Error('stored lock does not match its parameters');
    const inst = instanceOf(lock, n);
    const state = await this.loadRhoState(job, inst);
    const plan = await this.planEngine(inst, job);
    if (ctl.stop) return this.stopped(job, ctl);
    this.emit('engine', { jobId: job.id, ...plan });
    const expected = expectedWork(n);
    const gpu = o.gpu;
    const miner = new Miner(inst, {
      engine: plan.engine, threads: o.threads, walksPerThread: o.walksPerThread, state, wasmModule: this.wasmModule,
      createWorker: o.createWorker, gpuWalks: gpu.walks, minGpuDpBits: gpu.minDpBits,
      createGpuEngine: o.createGpuEngine ?? ((spec, walks) => WebGpuEngine.create(spec, walks, { device: this.gpuDevice, M: gpu.M, wasmModule: this.wasmModule })),
      onFallback: (reason) => this.emit('engine', { jobId: job.id, engine: 'wasm', fallback: true, reason }),
      onProgress: (p) => {
        const rem = remainingWork(p.ops, expected);
        this.emit('progress', {
          jobId: job.id, phase: 'solve', ops: p.ops, expected, fraction: p.ops / expected, rate: p.rate,
          etaSeconds: p.rate > 0 ? rem.mean / p.rate : null, etaP90Seconds: p.rate > 0 ? rem.p90 / p.rate : null,
          elapsedMs: p.elapsedMs, dps: p.dps, dpBits: p.dpBits, walks: p.walks, engine: plan.engine,
        });
      },
    });
    ctl.miner = miner;
    if (ctl.stop) miner.stop();
    let saving = null;
    const timer = setInterval(() => {
      if (saving || ctl.stop) return;
      saving = this.checkpoint(job, miner)
        .catch((e) => {
          // a checkpoint racing with the end of the run (solved, paused, killed) is harmless
          if (!ctl.stop && !ctl.killed && !miner.result && !miner.stopped) this.emit('error', { jobId: job.id, error: 'checkpoint: ' + e.message });
        })
        .finally(() => { saving = null; });
    }, o.checkpointMs);
    let res;
    try {
      res = await miner.solve();
    } finally {
      clearInterval(timer);
    }
    await saving;
    if (ctl.killed) return;
    if (res.status !== 'solved') {
      await this.checkpoint(job, miner);
      miner.destroy();
      return this.stopped(job, ctl);
    }
    await this.finish(job, params, n, res);
  }

  async finish(job, params, n, res) {
    // final re-verification with the BigInt mirror of the contract check (SPEC 5-7)
    const v = verifyLock(params, n, res.k);
    if (v.error) throw new Error(`internal: solution failed the reference check (${v.error}: ${v.detail})`);
    const root = hex32(v.lock.root);
    const solution = {
      id: root, jobId: job.id, chainId: params.chainId, collection: params.collection, miner: params.miner,
      level: params.level, serial: params.serial, counter: params.counter, n: toHex(n), k: toHex(res.k), root,
      commit: hex32(v.commit), to: params.collection,
      calldata: encodeMint({ level: params.level, serial: params.serial, counter: params.counter, n, k: res.k }),
      ops: res.ops, elapsedMs: res.elapsedMs, createdAt: Date.now(), submitted: false, txHash: null,
    };
    await this.storage.put('solutions', solution.id, solution);
    this.solutionsById.set(solution.id, solution);
    job.solutionId = solution.id;
    job.rho = null;
    await this.storage.deletePrefix('dps', root + ':');
    this.setStatus(job, 'solved');
    await this.save(job);
    this.emit('solved', { jobId: job.id, solution: structuredClone(solution) });
  }
}

export { LockError };
