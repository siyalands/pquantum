// Orchestrator: runs walks on several lanes (Web Workers with the wasm/js engine,
// or an in-thread WebGPU engine), feeds distinguished points to the collector,
// verifies the solution, and can snapshot/resume its full state.

import { normalizeInstance, instanceToJSON, verifySolution } from './curve.js';
import { randBelow, toBig, toHex } from './bigint.js';
import { makeSpec, expectedWork, chooseDpBits } from './spec.js';
import { Collector } from './collector.js';

export const STATE_FORMAT = 'pq-rho-state';
export const STATE_VERSION = 1;

const isBrowser = typeof window !== 'undefined' || typeof WorkerGlobalScope !== 'undefined';

export function defaultThreads() {
  if (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) return navigator.hardwareConcurrency;
  return 4;
}

async function defaultWorkerFactory() {
  if (isBrowser) {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    return { post: (m) => w.postMessage(m), onMessage: (cb) => { w.onmessage = (e) => cb(e.data); }, terminate: () => w.terminate() };
  }
  const { Worker: NodeWorker } = await import('node:worker_threads');
  const w = new NodeWorker(new URL('./worker.js', import.meta.url));
  return { post: (m) => w.postMessage(m), onMessage: (cb) => w.on('message', cb), terminate: () => w.terminate() };
}

class WorkerLane {
  constructor(w) {
    this.w = w;
    this.pending = new Map();
    this.seq = 0;
    w.onMessage((m) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.ok) p.resolve(m); else p.reject(new Error(m.error));
    });
  }
  call(msg) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.w.post({ ...msg, id });
    });
  }
  init(engine, spec, walks, extra) { return this.call({ type: 'init', engine, spec, walks, ...extra }); }
  run(steps) { return this.call({ type: 'run', steps }); }
  exportWalks() { return this.call({ type: 'export' }).then((r) => r.walks); }
  terminate() { this.w.terminate(); }
}

/** Lane around an engine that lives in this thread (WebGPU). */
class LocalLane {
  constructor(engine) { this.engine = engine; }
  async init() { return {}; }
  async run(steps) {
    const t0 = performance.now();
    const dps = await this.engine.runRaw(steps);
    return { dps, ms: performance.now() - t0, stats: this.engine.getStats() };
  }
  async exportWalks() { return this.engine.exportWalks(); }
  terminate() { this.engine.destroy(); }
}

/**
 * new Miner(instance, options)
 *   engine:          'wasm' (default) | 'js' | 'webgpu' | 'hybrid' (webgpu + wasm threads)
 *   threads:         worker count for wasm/js (default navigator.hardwareConcurrency)
 *   walksPerThread:  parallel walks per worker (default 512 wasm, 8 js)
 *   gpuWalks:        walks on the GPU (default 16384)
 *   dpBits:          distinguished-point bits (default: chosen from total walks)
 *   state:           object from snapshot() to resume
 *   targetMs:        wall time per engine call (default 200)
 *   onProgress(p):   called ~2x/s with {ops, expected, rate, dps, elapsedMs, ...}
 *   wasmModule:      WebAssembly.Module / bytes / URL of pq_rho.wasm (optional)
 *   createWorker:    custom worker factory (optional)
 *   createGpuEngine: async (spec, walks) => engine (required for webgpu/hybrid; see engines/webgpu-engine.js)
 */
export class Miner {
  constructor(instance, opts = {}) {
    this.inst = normalizeInstance(instance);
    this.opts = { engine: 'wasm', targetMs: 200, ...opts };
    this.collector = new Collector(this.inst);
    this.lanes = [];
    this.stopped = false;
    this.ops = 0;
    this.elapsedMs = 0;
    this.result = null;
  }

  laneWalkCounts() {
    const o = this.opts;
    const threads = o.threads ?? defaultThreads();
    const per = o.walksPerThread ?? (o.engine === 'js' ? 8 : 512);
    const plan = [];
    if (o.engine === 'webgpu' || o.engine === 'hybrid') plan.push({ kind: 'webgpu', walks: o.gpuWalks ?? 16384 });
    if (o.engine === 'hybrid') for (let i = 0; i < Math.max(1, threads - 1); i++) plan.push({ kind: 'wasm', walks: per });
    if (o.engine === 'wasm' || o.engine === 'js') for (let i = 0; i < threads; i++) plan.push({ kind: o.engine, walks: per });
    return plan;
  }

  randomWalk() {
    const n = this.inst.n;
    return { a: 1n + randBelow(n - 1n), b: 1n + randBelow(n - 1n) };
  }

  /** Run until solved or stopped. Resolves {status:'solved', k} or {status:'stopped'}. */
  async solve() {
    const o = this.opts;
    const st = o.state;
    if (st) {
      if (st.format !== STATE_FORMAT) throw new Error('not a miner state');
      const si = normalizeInstance(st.instance);
      for (const k of Object.keys(si)) if (si[k] !== this.inst[k]) throw new Error('state belongs to another instance');
      this.ops = st.ops ?? 0;
      this.elapsedMs = st.elapsedMs ?? 0;
      const k = this.collector.load(st.dps ?? []);
      if (k !== null) return this.finish(k);
    }
    const plan = this.laneWalkCounts();
    const totalWalks = plan.reduce((s, l) => s + l.walks, 0);
    // The host can absorb a few tens of thousands of DPs per second; a GPU doing
    // ~5e8 ops/s therefore needs dpBits >= 14 whatever the instance size.
    const hasGpu = plan.some((l) => l.kind === 'webgpu');
    let dpBits = st?.dpBits ?? o.dpBits;
    if (dpBits === undefined) dpBits = Math.max(chooseDpBits(this.inst.n, totalWalks), hasGpu ? (o.minGpuDpBits ?? 14) : 0);
    const spec = makeSpec(this.inst, { walks: totalWalks, dpBits });
    this.spec = spec;
    const saved = (st?.walks ?? []).map(([a, b]) => ({ a: toBig(a), b: toBig(b) }));
    const take = (cnt) => Array.from({ length: cnt }, () => saved.pop() ?? this.randomWalk());

    this.lanes = await Promise.all(plan.map(async (l) => {
      if (l.kind === 'webgpu') {
        if (!o.createGpuEngine) throw new Error('createGpuEngine option is required for webgpu');
        // fresh GPU walks use cheap progression starts; saved ones are restored exactly
        const walks = saved.length >= l.walks ? take(l.walks) : l.walks;
        const eng = await o.createGpuEngine(spec, walks);
        const lane = new LocalLane(eng);
        lane.walks = l.walks;
        return lane;
      }
      const walks = take(l.walks);
      const lane = new WorkerLane(await (o.createWorker ?? defaultWorkerFactory)());
      await lane.init(l.kind, spec, walks, o.wasmModule instanceof WebAssembly.Module ? { wasmModule: o.wasmModule } : {});
      lane.walks = walks.length;
      return lane;
    }));

    const expected = expectedWork(this.inst.n);
    const t0 = performance.now();
    const base = this.elapsedMs;
    let lastReport = 0;
    const report = (force) => {
      const now = performance.now();
      this.elapsedMs = base + (now - t0);
      if (!o.onProgress || (!force && now - lastReport < 500)) return;
      lastReport = now;
      const rate = this.lanes.reduce((s, l) => s + (l.rate ?? 0), 0);
      o.onProgress({ ops: this.ops, expected, rate, dps: this.collector.size, elapsedMs: this.elapsedMs, dpBits: spec.dpBits, walks: totalWalks });
    };

    let solvedK = null;
    const loop = async (lane) => {
      let steps = 4;
      while (!this.stopped && solvedK === null) {
        const r = await lane.run(steps);
        const ops = steps * lane.walks;
        this.ops += ops;
        lane.rate = (ops / Math.max(r.ms, 0.01)) * 1000;
        const k = this.collector.addAll(r.dps);
        if (k !== null) { solvedK = k; this.stopped = true; }
        // aim for targetMs per call
        const f = Math.min(4, Math.max(0.25, o.targetMs / Math.max(r.ms, 0.5)));
        steps = Math.max(1, Math.round(steps * f));
        report(false);
      }
    };
    await Promise.all(this.lanes.map(loop));
    report(true);
    if (solvedK !== null) return this.finish(solvedK);
    return { status: 'stopped' };
  }

  finish(k) {
    if (!verifySolution(this.inst, k)) throw new Error('internal: unverified solution');
    this.result = { status: 'solved', k, ops: this.ops, elapsedMs: this.elapsedMs, dpBits: this.spec?.dpBits, stats: { ...this.collector.stats, dps: this.collector.size } };
    this.destroy();
    return this.result;
  }

  /** Ask all lanes to stop after their current call; solve() then resolves {status:'stopped'}. */
  stop() {
    this.stopped = true;
  }

  /** JSON-able state. Call while running or after stop(), before destroy(). */
  async snapshot() {
    const walks = [];
    for (const lane of this.lanes) for (const w of await lane.exportWalks()) walks.push([toHex(w.a), toHex(w.b)]);
    return {
      format: STATE_FORMAT,
      version: STATE_VERSION,
      instance: instanceToJSON(this.inst),
      dpBits: this.spec?.dpBits ?? this.opts.state?.dpBits,
      ops: this.ops,
      elapsedMs: this.elapsedMs,
      dps: this.collector.serialize(),
      walks,
    };
  }

  destroy() {
    for (const l of this.lanes) l.terminate();
    this.lanes = [];
  }
}
