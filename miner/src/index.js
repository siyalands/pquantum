// Public entry point of the miner library (see README.md, "API for the site").

export { MinerClient, jobIdOf, JOB_STATUSES } from './jobs.js';
export { MemoryStorage, IndexedDbStorage, defaultStorage, STORES } from './storage.js';
export {
  TAGS, MIN_BITS, MAX_BITS, MR_ROUNDS, EMBED_MAX, LEVEL_UNIT, LockError,
  primeOf, lockRoot, curveB, bOk, hashToCurve, deriveLock, isPrimeSpec, mrBase, hasseOk, embedOk, orderProblem,
  verifyLock, commitOf, seedFrom, seedFallback, instanceOf, expectedCounters, H, U, hex32, toHex,
} from './lock.js';
export { findCounter, evalCounter, countOrderJs, WasmOrder, hasTwoTorsion, bsgsParams } from './order.js';
export { encodeMint, decodeMint, MINT_SELECTOR, MINT_SIGNATURE } from './calldata.js';
export {
  epochOf, epochSize, createdBefore, tokensLeftInEpoch, floorUnits, floorBits, effFloor, currentLevel, requiredBits,
  unitsToBits, levelAccepted, acceptedAt, chooseLevel, solutionStatus, nextSerial, expectedOps, estimateSolveSeconds,
  remainingWork, MINT_STEP, IDLE_GRACE, RELIEF_MAX, P90_FACTOR,
} from './policy.js';
export { Miner } from './miner.js';
export { verifySolution, validateInstance } from './curve.js';
export { WebGpuEngine, gpuCrossCheck, MAX_GPU_LIMBS } from './engines/webgpu-engine.js';
export { loadWasmModule } from './engines/wasm-engine.js';
