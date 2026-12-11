// Type declarations for the public API (src/index.js). Hand-written; keep in step with the sources.

export type Hex = `0x${string}`;
export type BigIntish = bigint | number | string;

// ------------------------------------------------------------------ jobs

export interface LockParams {
  chainId: BigIntish;
  collection: string; // 0x address
  miner: string; // 0x address = the account that will send mint()
  level: number; // 40..256
  serial: BigIntish; // uint64
}

export type JobStatus = 'queued' | 'searching' | 'solving' | 'paused' | 'solved' | 'error';

export interface Job {
  id: string; // `${chainId}:${collection}:${miner}:${level}:${serial}`, lower-case
  params: { chainId: string; collection: string; miner: string; level: number; serial: string };
  status: JobStatus;
  createdAt: number;
  updatedAt: number;
  error: string | null;
  search: { next: string; tried: number; counted: number; ops: number; ms: number };
  lock: null | { counter: string; n: Hex; root: Hex; p: Hex; a: Hex; b: Hex; gx: Hex; gy: Hex; px: Hex; py: Hex };
  rho: null | { dpBits: number; ops: number; elapsedMs: number; walks: [Hex, Hex][]; dpCount: number; chunks: number };
  solutionId: string | null;
}

export interface Solution {
  id: Hex; // the lock root
  jobId: string;
  chainId: string;
  collection: string;
  miner: string;
  level: number;
  serial: string;
  counter: string;
  n: Hex;
  k: Hex;
  root: Hex;
  commit: Hex; // H(TAG_COMMIT, root, k), SPEC 7
  to: string; // = collection
  calldata: Hex; // mint(level, serial, counter, n, k), 164 bytes; send with value = mintPrice()
  ops: number;
  elapsedMs: number;
  createdAt: number;
  submitted: boolean;
  txHash: string | null;
  submittedAt?: number;
}

export interface SearchProgress {
  jobId: string;
  phase: 'search';
  done?: boolean;
  counter: string; // lowest counter not yet ruled out (or the found counter when done)
  tried: number;
  counted: number;
  ops: number;
  expectedTried?: number;
  rate?: number; // counters per second
  etaSeconds?: number | null;
  elapsedMs: number;
}

export interface SolveProgress {
  jobId: string;
  phase: 'solve';
  ops: number; // group operations so far (all sessions)
  expected: number; // mean work sqrt(pi n / 4)
  fraction: number; // ops / expected; NOT a progress bar, rho can run past 1
  rate: number; // ops per second (the hashrate)
  etaSeconds: number | null; // expected remaining time given that it is not solved yet
  etaP90Seconds: number | null;
  elapsedMs: number;
  dps: number;
  dpBits: number;
  walks: number;
  engine: EngineName;
}

export type EngineName = 'wasm' | 'js' | 'webgpu' | 'hybrid';

export interface MinerClientOptions {
  storage?: MinerStorage;
  engine?: 'auto' | EngineName;
  threads?: number;
  searchThreads?: number;
  walksPerThread?: number;
  checkpointMs?: number;
  concurrency?: number;
  autoStart?: boolean;
  maxBabyLog2?: number;
  gpu?: { minBits?: number; walks?: number; M?: number; crossCheck?: boolean; minDpBits?: number };
  wasmModule?: WebAssembly.Module | ArrayBuffer | ArrayBufferView | URL | string;
  createWorker?: () => Promise<{ post(m: unknown): void; onMessage(cb: (m: any) => void): void; terminate(): void }>;
  createGpuEngine?: (spec: unknown, walks: number | { a: bigint; b: bigint }[]) => Promise<unknown>;
}

export interface MinerEvents {
  job: { job: Job };
  progress: SearchProgress | SolveProgress;
  solved: { jobId: string; solution: Solution };
  error: { jobId: string; error: string };
  engine: { jobId: string; engine: EngineName; reason?: string; fallback?: boolean };
}

export class MinerClient {
  constructor(opts?: MinerClientOptions);
  readonly storage: MinerStorage;
  init(): Promise<void>;
  on<E extends keyof MinerEvents>(event: E, fn: (e: MinerEvents[E]) => void): () => void;
  addJob(params: LockParams, opts?: { start?: boolean }): Promise<Job>;
  getJob(id: string): Job | undefined;
  listJobs(): Job[];
  pause(id: string, opts?: { keepQueued?: boolean }): Promise<Job>;
  resume(id: string): Promise<Job>;
  remove(id: string): Promise<void>;
  start(): void;
  listSolutions(opts?: { includeSubmitted?: boolean }): Solution[];
  getSolution(id: string): Solution | undefined;
  markSubmitted(id: string, opts?: { txHash?: string | null }): Promise<Solution>;
  removeSolution(id: string): Promise<void>;
  takenSerials(p: { chainId: BigIntish; collection: string; miner: string }): bigint[];
  planEngine(inst: { p: bigint }): Promise<{ engine: EngineName; reason?: string }>;
  close(): Promise<void>;
  kill(): void;
}

export function jobIdOf(p: LockParams): string;
export const JOB_STATUSES: JobStatus[];

// ------------------------------------------------------------------ storage

export interface MinerStorage {
  get(store: string, key: string): Promise<any>;
  put(store: string, key: string, value: any): Promise<void>;
  delete(store: string, key: string): Promise<void>;
  list(store: string, prefix?: string): Promise<[string, any][]>;
  deletePrefix(store: string, prefix: string): Promise<void>;
}
export class MemoryStorage implements MinerStorage {
  constructor(data?: Map<string, Map<string, any>>);
  get(store: string, key: string): Promise<any>;
  put(store: string, key: string, value: any): Promise<void>;
  delete(store: string, key: string): Promise<void>;
  list(store: string, prefix?: string): Promise<[string, any][]>;
  deletePrefix(store: string, prefix: string): Promise<void>;
}
export class IndexedDbStorage implements MinerStorage {
  constructor(name?: string, opts?: { indexedDB?: IDBFactory });
  get(store: string, key: string): Promise<any>;
  put(store: string, key: string, value: any): Promise<void>;
  delete(store: string, key: string): Promise<void>;
  list(store: string, prefix?: string): Promise<[string, any][]>;
  deletePrefix(store: string, prefix: string): Promise<void>;
  close(): void;
}
export function defaultStorage(name?: string): MinerStorage;
export const STORES: string[];

// ------------------------------------------------------------------ lock (SPEC 4-7, 13)

export interface Lock {
  p: bigint; a: bigint; b: bigint; root: Uint8Array; degenerate: boolean;
  gx: bigint; gy: bigint; gIncrements: number; px: bigint; py: bigint; pIncrements: number;
}
export type LockErrorCode = 'BadLevel' | 'BadCurve' | 'BadOrder' | 'BadSolution';
export class LockError extends Error { code: LockErrorCode; detail?: string; }
export const TAGS: Readonly<Record<'TAG_ROOT' | 'TAG_B' | 'TAG_G' | 'TAG_P' | 'TAG_MR' | 'TAG_COMMIT' | 'TAG_SEED' | 'TAG_SEED_FALLBACK', Uint8Array>>;
export const MIN_BITS: 40;
export const MAX_BITS: 256;
export const MR_ROUNDS: 16;
export const EMBED_MAX: 32;
export const LEVEL_UNIT: 240;
export function primeOf(level: number): bigint;
export function lockRoot(p: LockParams & { counter: BigIntish }): Uint8Array;
export function curveB(root: Uint8Array, p: bigint): bigint;
export function bOk(b: bigint, p: bigint): boolean;
export function hashToCurve(tag: Uint8Array, root: Uint8Array, b: bigint, p: bigint): { x: bigint; y: bigint; increments: number };
export function deriveLock(p: LockParams & { counter: BigIntish }, opts?: { withPoints?: boolean }): Lock;
export function isPrimeSpec(n: BigIntish): boolean;
export function mrBase(n: bigint, i: number): bigint;
export function hasseOk(n: bigint, p: bigint): boolean;
export function embedOk(n: bigint, p: bigint): boolean;
export function orderProblem(lock: Lock, n: BigIntish, opts?: { strict?: boolean }): string | null;
export function verifyLock(p: LockParams & { counter: BigIntish }, n: BigIntish, k: BigIntish): { error: LockErrorCode | null; detail: string; lock?: Lock; commit?: Uint8Array };
export function commitOf(root: Uint8Array, k: BigIntish): Uint8Array;
export function seedFrom(commit: Uint8Array, blockhash: Uint8Array | string): Uint8Array;
export function seedFallback(commit: Uint8Array): Uint8Array;
export function instanceOf(lock: Lock, n: BigIntish): { p: bigint; a: bigint; b: bigint; gx: bigint; gy: bigint; n: bigint; px: bigint; py: bigint };
export function expectedCounters(level: number): number;
export function H(...words: (BigIntish | Uint8Array)[]): Uint8Array;
export function U(bytes: Uint8Array): bigint;
export function hex32(bytes: Uint8Array): Hex;
export function toHex(x: BigIntish): Hex;

// ------------------------------------------------------------------ curve search (SPEC 6, 18.2)

export interface CounterResult { counter: bigint; ok: boolean; n?: bigint; reason?: string; ops: number }
export class WasmOrder {
  static create(opts?: { module?: MinerClientOptions['wasmModule'] }): Promise<WasmOrder>;
  count(c: { p: bigint; a: bigint; Q: { x: bigint; y: bigint } }, opts?: { maxBabyLog2?: number; lanes?: number }):
    { status: 'found'; t: bigint; ops: number } | { status: 'composite' | 'notfound' | 'badinput'; ops: number };
}
export function countOrderJs(c: { p: bigint; a: bigint; Q: { x: bigint; y: bigint } }, opts?: { maxBabyLog2?: number }):
  { status: 'found'; t: bigint; ops: number } | { status: 'composite' | 'notfound'; ops: number };
export function hasTwoTorsion(b: bigint, p: bigint): boolean;
export function bsgsParams(p: bigint, opts?: { maxBabyLog2?: number }): { m: bigint; S: bigint; imax: bigint };
export function evalCounter(p: LockParams & { counter: BigIntish }, engine: WasmOrder | 'js', opts?: { maxBabyLog2?: number }): CounterResult;
export function findCounter(p: LockParams, opts?: { start?: BigIntish; engine?: WasmOrder | 'js'; onCounter?: (r: CounterResult) => void; shouldStop?: () => boolean; maxBabyLog2?: number }):
  Promise<{ counter: bigint; n: bigint; tried: number; counted: number; ops: number; ms: number } | null>;

// ------------------------------------------------------------------ calldata (SPEC 8.1)

export const MINT_SELECTOR: '0x20895295';
export const MINT_SIGNATURE: 'mint(uint16,uint64,uint64,uint256,uint256)';
export function encodeMint(f: { level: BigIntish; serial: BigIntish; counter: BigIntish; n: BigIntish; k: BigIntish }): Hex;
export function decodeMint(data: string): { level: bigint; serial: bigint; counter: bigint; n: bigint; k: bigint };

// ------------------------------------------------------------------ policy (SPEC 9, 10, 18.5)

export interface ControllerState { storedLevel: number; lastMintTime: number; startBits: number }
export function epochOf(id: number): number;
export function epochSize(e: number): number;
export function createdBefore(e: number): number;
export function tokensLeftInEpoch(totalMinted: number): number;
export function floorUnits(e: number, startBits: number): number;
export function floorBits(e: number, startBits: number): number;
export function effFloor(e: number, idle: number, startBits: number): number;
export function currentLevel(s: ControllerState, epoch: number, t: number): number;
export function requiredBits(s: ControllerState, epoch: number, t: number): number;
export function unitsToBits(units: number): number;
export function levelAccepted(level: number, currentLevelUnits: number): boolean;
export function acceptedAt(level: number, s: ControllerState, epoch: number, now: number): number;
export function chooseLevel(a: { requiredBits: number; epoch?: number; startBits?: number; expectedSeconds?: (bits: number) => number; epochEndsInSeconds?: number }): { level: number; reason: string };
export function solutionStatus(s: { level: number | string }, chain: { currentLevelUnits: number; serialUsed: boolean }): 'used' | 'ready' | 'wait-level';
export function nextSerial(isUsed: (s: bigint) => boolean | Promise<boolean>, taken?: Iterable<BigIntish>, start?: BigIntish): Promise<bigint>;
export function expectedOps(bits: number): number;
export function estimateSolveSeconds(bits: number, opsPerSecond: number): number;
export function remainingWork(ops: number, expected: number): { mean: number; p90: number };
export const MINT_STEP: 60;
export const IDLE_GRACE: 3600;
export const RELIEF_MAX: 480;
export const P90_FACTOR: 1.7;

// ------------------------------------------------------------------ low level

export class Miner {
  constructor(instance: Record<string, BigIntish>, opts?: Record<string, unknown>);
  solve(): Promise<{ status: 'solved'; k: bigint; ops: number; elapsedMs: number } | { status: 'stopped' }>;
  stop(): void;
  kill(): void;
  snapshot(opts?: { dpsFrom?: number }): Promise<unknown>;
  destroy(): void;
}
export function verifySolution(instance: Record<string, BigIntish>, k: BigIntish): boolean;
export function validateInstance(instance: Record<string, BigIntish>): Record<string, bigint>;
export class WebGpuEngine {
  static unsupported(spec: { L: number; dpBits: number }): string | null;
}
export function gpuCrossCheck(spec: unknown, opts?: { device?: unknown; M?: number; NT?: number; steps?: number; wasmModule?: unknown }): Promise<{ ok: boolean; detail: string }>;
export const MAX_GPU_LIMBS: 6;
export function loadWasmModule(source?: MinerClientOptions['wasmModule']): Promise<WebAssembly.Module>;
