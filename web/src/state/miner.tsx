// One MinerClient for the whole app (pq-miner, linked from ../miner). It lives as long as the tab: mining keeps
// running while you browse other pages, and jobs and solutions persist in IndexedDB across reloads.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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

interface MinerCtx {
  client: MinerClient | null;
  ready: boolean;
  initError: string | null;
  jobs: Job[];
  solutions: Solution[];
  progress: Record<string, SearchProgress | SolveProgress>;
  engines: Record<string, { engine: EngineName; reason?: string; fallback?: boolean }>;
  errors: Record<string, string>;
  prefs: MinerPrefs;
  setPrefs: (p: MinerPrefs) => void;
  maxThreads: number;
  benchmark: Benchmark | null;
  benchmarking: boolean;
  runBenchmark: () => Promise<void>;
  /** rate for a level: live rate of a running job at that limb count if any, else the benchmark */
  rateFor: (bits: number) => number | null;
  refresh: () => void;
}

const Ctx = createContext<MinerCtx | null>(null);
const PREFS_KEY = 'pq.miner.prefs';
const BENCH_KEY = 'pq.miner.bench';
const maxThreads = typeof navigator !== 'undefined' ? Math.max(1, navigator.hardwareConcurrency || 4) : 4;

function loadPrefs(): MinerPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    const engine: EnginePref = ['auto', 'wasm', 'js'].includes(p.engine) ? p.engine : 'auto';
    const threads = Number.isInteger(p.threads) && p.threads >= 1 && p.threads <= maxThreads ? p.threads : maxThreads;
    return { engine, threads };
  } catch {
    return { engine: 'auto', threads: maxThreads };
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

export function MinerProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefsState] = useState<MinerPrefs>(loadPrefs);
  const [client, setClient] = useState<MinerClient | null>(null);
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [solutions, setSolutions] = useState<Solution[]>([]);
  const [progress, setProgress] = useState<Record<string, SearchProgress | SolveProgress>>({});
  const [engines, setEngines] = useState<MinerCtx['engines']>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [benchmark, setBenchmark] = useState<Benchmark | null>(loadBench);
  const [benchmarking, setBenchmarking] = useState(false);
  const clientRef = useRef<MinerClient | null>(null);

  const refresh = useCallback(() => {
    const c = clientRef.current;
    if (!c) return;
    setJobs(c.listJobs());
    setSolutions(c.listSolutions({ includeSubmitted: true }));
  }, []);

  // (Re)create the client when the engine or thread preference changes. Running jobs are checkpointed by close()
  // and resume in the new client.
  useEffect(() => {
    let cancelled = false;
    const c = new MinerClient({
      storage: new IndexedDbStorage('pquantum-miner'),
      engine: prefs.engine,
      threads: prefs.threads,
      checkpointMs: 15_000,
    });
    clientRef.current = c;
    setClient(c);
    setReady(false);
    const offs = [
      c.on('job', () => refresh()),
      c.on('solved', () => refresh()),
      c.on('progress', (e) => setProgress((p) => ({ ...p, [e.jobId]: e }))),
      c.on('engine', (e) => setEngines((p) => ({ ...p, [e.jobId]: { engine: e.engine, reason: e.reason, fallback: e.fallback } }))),
      c.on('error', (e) => setErrors((p) => ({ ...p, [e.jobId]: e.error }))),
    ];
    c.init()
      .then(() => {
        if (cancelled) return;
        setReady(true);
        setInitError(null);
        refresh();
      })
      .catch((e) => !cancelled && setInitError(String(e?.message ?? e)));
    const onHide = () => {
      for (const j of c.listJobs()) if (j.status === 'solving' || j.status === 'searching') void c.pause(j.id, { keepQueued: true });
    };
    addEventListener('pagehide', onHide);
    return () => {
      cancelled = true;
      removeEventListener('pagehide', onHide);
      offs.forEach((f) => f());
      void c.close();
    };
  }, [prefs.engine, prefs.threads, refresh]);

  useEffect(() => {
    const id = setInterval(refresh, 1000);
    return () => clearInterval(id);
  }, [refresh]);

  const setPrefs = useCallback((p: MinerPrefs) => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    setPrefsState(p);
  }, []);

  const runBenchmark = useCallback(async () => {
    setBenchmarking(true);
    try {
      const rates: Record<number, number> = {};
      rates[2] = await measure(64, prefs.threads, 2.5);
      rates[3] = await measure(96, prefs.threads, 1.5);
      rates[4] = await measure(128, prefs.threads, 1.5);
      const b = { rates, threads: prefs.threads, at: Date.now() };
      localStorage.setItem(BENCH_KEY, JSON.stringify(b));
      setBenchmark(b);
    } finally {
      setBenchmarking(false);
    }
  }, [prefs.threads]);

  const rateFor = useCallback(
    (bits: number) => {
      const L = limbsFor(bits);
      for (const j of jobs) {
        const p = progress[j.id];
        if (j.status === 'solving' && p && p.phase === 'solve' && p.rate > 0 && limbsFor(j.params.level) === L) return p.rate;
      }
      if (!benchmark) return null;
      if (benchmark.rates[L]) return benchmark.rates[L] * (prefs.threads / benchmark.threads);
      // beyond 128 bits: scale the 4-limb rate by the square of the limb ratio (Montgomery multiplication cost)
      const r4 = benchmark.rates[4];
      return r4 ? (r4 * 16) / (L * L) * (prefs.threads / benchmark.threads) : null;
    },
    [jobs, progress, benchmark, prefs.threads],
  );

  const value = useMemo<MinerCtx>(
    () => ({ client, ready, initError, jobs, solutions, progress, engines, errors, prefs, setPrefs, maxThreads, benchmark, benchmarking, runBenchmark, rateFor, refresh }),
    [client, ready, initError, jobs, solutions, progress, engines, errors, prefs, setPrefs, benchmark, benchmarking, runBenchmark, rateFor, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMiner(): MinerCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useMiner outside MinerProvider');
  return c;
}
