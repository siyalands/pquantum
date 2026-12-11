// One MinerClient per tab (pq-miner, linked from ../miner), held in a module-level store rather than a provider, so
// this chunk (and the WASM) loads only when the Mine page opens or a job from an earlier visit is still running
// (main.tsx checks the "pq.miner.active" flag at idle). Mining keeps running while you browse other pages; jobs and
// solutions persist in IndexedDB across reloads.
//
// UI cost while mining: all curve arithmetic runs in workers. Progress events are coalesced here and published at
// most 4 times per second; job lists are re-read only on job events and every 2 s while something runs.

import { useSyncExternalStore } from 'react';
import { IndexedDbStorage, Miner, MinerClient, type EngineName, type Job, type SearchProgress, type Solution, type SolveProgress } from 'pq-miner';
import benchCurves from '../generated/bench-curves.json';
import { limbsFor } from '../lib/math';

export type EnginePref = 'auto' | 'wasm' | 'js';
export interface MinerPrefs { engine: EnginePref; threads: number }

export interface Benchmark {
  /** curve operations per second by 32-bit limb count (2 = up to 64 bits, 3 = 65–96, 4 = 97–128) */
  rates: Record<number, number>;
  threads: number;
  at: number;
}

export interface MinerSnapshot {
  client: MinerClient | null;
  ready: boolean;
  initError: string | null;
  jobs: Job[];
  solutions: Solution[];
  progress: Record<string, SearchProgress | SolveProgress>;
  engines: Record<string, { engine: EngineName; reason?: string; fallback?: boolean }>;
  errors: Record<string, string>;
  prefs: MinerPrefs;
  maxThreads: number;
  benchmark: Benchmark | null;
  benchmarking: boolean;
}

const PREFS_KEY = 'pq.miner.prefs';
const BENCH_KEY = 'pq.miner.bench';
export const ACTIVE_KEY = 'pq.miner.active';
const maxThreads = typeof navigator !== 'undefined' ? Math.max(1, navigator.hardwareConcurrency || 4) : 4;
/** Default: every core but one, so the page itself (and the rest of the machine) stays responsive. */
export const defaultThreads = Math.max(1, maxThreads - 1);
const PROGRESS_MS = 250;

function loadPrefs(): MinerPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    const engine: EnginePref = ['auto', 'wasm', 'js'].includes(p.engine) ? p.engine : 'auto';
    const threads = Number.isInteger(p.threads) && p.threads >= 1 && p.threads <= maxThreads ? p.threads : defaultThreads;
    return { engine, threads };
  } catch {
    return { engine: 'auto', threads: defaultThreads };
  }
}
function loadBench(): Benchmark | null {
  try {
    const b = JSON.parse(localStorage.getItem(BENCH_KEY) || 'null');
    return b && b.rates ? b : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Measures wasm curve operations per second on a throwaway test curve (miner/testdata), all chosen threads. */
async function measure(bits: number, threads: number, seconds: number): Promise<number> {
  const c = (benchCurves as Array<Record<string, string | number>>).find((x) => x.bits === bits);
  if (!c) throw new Error(`no benchmark curve for ${bits} bits`);
  const inst = { p: c.p, a: c.a, b: c.b, gx: c.gx, gy: c.gy, n: c.n, px: c.px, py: c.py } as Record<string, string>;
  // dpBits 40: no distinguished point is ever found, so this cannot solve or store anything.
  const m = new Miner(inst, { engine: 'wasm', threads, walksPerThread: 512, dpBits: 40, targetMs: 150 }) as Miner & { ops: number };
  const run = m.solve().catch(() => null);
  try {
    await sleep(900);
    const o0 = m.ops, t0 = performance.now();
    await sleep(seconds * 1000);
    const ops = m.ops - o0;
    return (ops / (performance.now() - t0)) * 1000;
  } finally {
    m.kill();
    await run;
  }
}

// ---------------------------------------------------------------- store
let snap: MinerSnapshot = {
  client: null, ready: false, initError: null, jobs: [], solutions: [], progress: {}, engines: {}, errors: {},
  prefs: loadPrefs(), maxThreads, benchmark: loadBench(), benchmarking: false,
};
const listeners = new Set<() => void>();
function set(patch: Partial<MinerSnapshot>) {
  snap = { ...snap, ...patch };
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

let pendingProgress: Record<string, SearchProgress | SolveProgress> = {};
let progressTimer: ReturnType<typeof setTimeout> | null = null;
function queueProgress(e: SearchProgress | SolveProgress) {
  pendingProgress[e.jobId] = e;
  if (progressTimer) return;
  progressTimer = setTimeout(() => {
    progressTimer = null;
    const p = pendingProgress;
    pendingProgress = {};
    set({ progress: { ...snap.progress, ...p } });
  }, PROGRESS_MS);
}

const running = (jobs: Job[]) => jobs.some((j) => j.status === 'queued' || j.status === 'searching' || j.status === 'solving');
function sameJobs(a: Job[], b: Job[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id || a[i].status !== b[i].status || a[i].updatedAt !== b[i].updatedAt || a[i].rho?.ops !== b[i].rho?.ops) return false;
  return true;
}
function refresh() {
  const c = snap.client;
  if (!c) return;
  const jobs = c.listJobs();
  const solutions = c.listSolutions({ includeSubmitted: true });
  const patch: Partial<MinerSnapshot> = {};
  if (!sameJobs(jobs, snap.jobs)) patch.jobs = jobs;
  if (solutions.length !== snap.solutions.length || solutions.some((s, i) => s.id !== snap.solutions[i]?.id || s.submitted !== snap.solutions[i]?.submitted)) patch.solutions = solutions;
  if (Object.keys(patch).length) set(patch);
  try {
    if (running(jobs)) localStorage.setItem(ACTIVE_KEY, '1');
    else localStorage.removeItem(ACTIVE_KEY);
  } catch { /* private mode */ }
}

let offs: (() => void)[] = [];
let ticker: ReturnType<typeof setInterval> | null = null;
let onHide: (() => void) | null = null;

function createClient(prefs: MinerPrefs) {
  const c = new MinerClient({ storage: new IndexedDbStorage('pquantum-miner'), engine: prefs.engine, threads: prefs.threads, checkpointMs: 15_000 });
  offs = [
    c.on('job', () => refresh()),
    c.on('solved', () => refresh()),
    c.on('progress', (e) => queueProgress(e)),
    c.on('engine', (e) => set({ engines: { ...snap.engines, [e.jobId]: { engine: e.engine, reason: e.reason, fallback: e.fallback } } })),
    c.on('error', (e) => set({ errors: { ...snap.errors, [e.jobId]: e.error } })),
  ];
  set({ client: c, ready: false });
  c.init()
    .then(() => {
      if (snap.client !== c) return;
      set({ ready: true, initError: null });
      refresh();
    })
    .catch((e) => snap.client === c && set({ initError: String(e?.message ?? e) }));
  onHide = () => {
    for (const j of c.listJobs()) if (j.status === 'solving' || j.status === 'searching') void c.pause(j.id, { keepQueued: true });
  };
  addEventListener('pagehide', onHide);
  ticker = setInterval(() => running(snap.jobs) && refresh(), 2_000);
}
async function destroyClient() {
  const c = snap.client;
  offs.forEach((f) => f());
  offs = [];
  if (ticker) clearInterval(ticker);
  if (onHide) removeEventListener('pagehide', onHide);
  if (c) await c.close(); // running jobs are checkpointed and resume in the next client
}

/** Starts the miner once (idempotent). */
export function ensureMiner() {
  if (!snap.client) createClient(snap.prefs);
}

export const minerActions = {
  refresh,
  async setPrefs(p: MinerPrefs) {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    set({ prefs: p });
    await destroyClient();
    createClient(p);
  },
  async runBenchmark() {
    set({ benchmarking: true });
    try {
      const t = snap.prefs.threads;
      const rates: Record<number, number> = {};
      rates[2] = await measure(64, t, 2.5);
      rates[3] = await measure(96, t, 1.5);
      rates[4] = await measure(128, t, 1.5);
      const b = { rates, threads: t, at: Date.now() };
      localStorage.setItem(BENCH_KEY, JSON.stringify(b));
      set({ benchmark: b });
    } finally {
      set({ benchmarking: false });
    }
  },
};

/** rate for a level: live rate of a running job at that limb count if any, else the benchmark */
export function rateFor(s: MinerSnapshot, bits: number): number | null {
  const L = limbsFor(bits);
  for (const j of s.jobs) {
    const p = s.progress[j.id];
    if (j.status === 'solving' && p && p.phase === 'solve' && p.rate > 0 && limbsFor(j.params.level) === L) return p.rate;
  }
  const b = s.benchmark;
  if (!b) return null;
  if (b.rates[L]) return b.rates[L] * (s.prefs.threads / b.threads);
  // beyond 128 bits: scale the 4-limb rate by the square of the limb ratio (Montgomery multiplication cost)
  const r4 = b.rates[4];
  return r4 ? ((r4 * 16) / (L * L)) * (s.prefs.threads / b.threads) : null;
}

export function useMiner() {
  const s = useSyncExternalStore(subscribe, () => snap);
  return { ...s, ...minerActions, rateFor: (bits: number) => rateFor(s, bits) };
}
