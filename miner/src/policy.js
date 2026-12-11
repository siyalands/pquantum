// Difficulty controller (SPEC 9), epochs (SPEC 10) and the miner's level policy (SPEC 18.5).
// Pure functions; the site reads the chain state (levelState(), totalMinted(), START_BITS(), ...)
// and passes plain numbers in. All times are unix seconds.

import { LEVEL_UNIT, MIN_BITS, MAX_BITS } from './lock.js';

export const MINT_STEP = 60;
export const DECAY_PER_SECOND = 1;
export const FLOOR_STEP_BITS = 2;
export const IDLE_GRACE = 3600;
export const RELIEF_MAX = 480;
/** 90th percentile of the rho running time relative to its mean (SPEC 18.5 uses 1.7x). */
export const P90_FACTOR = 1.7;

// ------------------------------------------------------------------ SPEC 10: epochs

const bitLen = (x) => (x <= 0 ? 0 : Math.floor(Math.log2(x)) + 1);
/** epochOf(id) = bitLength(id + 7) − 4 for id >= 1; epochOf(0) = 0. */
export const epochOf = (id) => (id >= 1 ? bitLen(id + 7) - 4 : 0);
export const epochSize = (e) => 8 * 2 ** e;
export const createdBefore = (e) => 8 * (2 ** e - 1);
/** Tokens that can still be minted in the epoch of the next token. */
export const tokensLeftInEpoch = (totalMinted) => createdBefore(epochOf(totalMinted + 1) + 1) - totalMinted;

// ------------------------------------------------------------------ SPEC 9: controller

export const floorUnits = (e, startBits) => LEVEL_UNIT * Math.min(startBits + FLOOR_STEP_BITS * e, MAX_BITS);
export const floorBits = (e, startBits) => Math.min(startBits + FLOOR_STEP_BITS * e, MAX_BITS);

export function effFloor(e, idle, startBits) {
  return Math.max(LEVEL_UNIT * startBits, floorUnits(e, startBits) - Math.min(RELIEF_MAX, Math.max(0, idle - IDLE_GRACE)));
}

/**
 * currentLevel(e, t) of SPEC 9, in units of 1/240 bit.
 * state: {storedLevel, lastMintTime, startBits}; e: epoch of the token about to be minted.
 */
export function currentLevel({ storedLevel, lastMintTime, startBits }, e, t) {
  const idle = Math.max(0, t - lastMintTime);
  const decayed = storedLevel > idle ? storedLevel - idle : 0;
  return Math.max(effFloor(e, idle, startBits), decayed);
}

export const unitsToBits = (units) => Math.ceil(units / LEVEL_UNIT);
export const requiredBits = (state, e, t) => unitsToBits(currentLevel(state, e, t));

/** A lock of `level` bits is accepted iff 240·level >= currentLevel (SPEC 8.2 step 6). */
export const levelAccepted = (level, currentLevelUnits) => LEVEL_UNIT * level >= currentLevelUnits;

/**
 * Earliest time >= now at which a lock of `level` bits is accepted, assuming nobody mints
 * meanwhile (the level only decays). Returns now if it is accepted already.
 */
export function acceptedAt(level, state, e, now) {
  const target = LEVEL_UNIT * level;
  if (currentLevel(state, e, now) <= target) return now;
  // decay is 1 unit/s above the floor; the floor itself only falls after IDLE_GRACE (and by RELIEF_MAX)
  let lo = now, hi = now + 1;
  while (currentLevel(state, e, hi) > target) {
    hi = now + 2 * (hi - now);
    if (hi - now > 1e9) return Infinity; // below START_BITS: never
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (currentLevel(state, e, mid) <= target) hi = mid; else lo = mid;
  }
  return hi;
}

// ------------------------------------------------------------------ SPEC 18.5: what to mine

/**
 * Which level to mine next.
 *   requiredBits       ceil(currentLevel / 240) now (Collection.requiredBits())
 *   epoch              epoch of the next token (Collection.currentEpoch())
 *   startBits          Collection.START_BITS()
 *   expectedSeconds(b) the miner's expected solve time for b bits (e.g. from estimateSolveSeconds)
 *   epochEndsInSeconds optional estimate of when the current epoch ends (the site's guess,
 *                      e.g. tokensLeftInEpoch * 60 s); without it the floor rule is not applied
 * Rule: aim at requiredBits, margin 0. When the level sits on the floor and the 90th-percentile
 * finish time (1.7x expected) is after the epoch ends, aim at the next epoch's floor.
 * Returns {level, reason}.
 */
export function chooseLevel({ requiredBits: req, epoch, startBits, expectedSeconds, epochEndsInSeconds }) {
  const level = Math.max(MIN_BITS, Math.min(MAX_BITS, req));
  const onFloor = startBits !== undefined && epoch !== undefined && level <= floorBits(epoch, startBits);
  if (onFloor && epochEndsInSeconds !== undefined && expectedSeconds) {
    const p90 = P90_FACTOR * expectedSeconds(level);
    if (p90 > epochEndsInSeconds) {
      const next = floorBits(epoch + 1, startBits);
      if (next > level) return { level: next, reason: 'floor: the epoch likely ends first, aiming at the next floor' };
    }
  }
  return { level, reason: 'required level' };
}

/**
 * Status of a finished solution against the chain (solutions never expire, SPEC 8.2).
 *   chain: {currentLevelUnits, serialUsed: boolean}
 * Returns 'used' | 'ready' | 'wait-level' (the level is above the solution's for now; it decays).
 */
export function solutionStatus(solution, { currentLevelUnits, serialUsed }) {
  if (serialUsed) return 'used';
  return levelAccepted(Number(solution.level), currentLevelUnits) ? 'ready' : 'wait-level';
}

/**
 * Lowest serial not used on chain and not taken by a local job/solution.
 * isUsed(serial) may be async (e.g. Collection.serialUsed(miner, serial)).
 */
export async function nextSerial(isUsed, taken = [], start = 0) {
  const local = new Set([...taken].map((s) => BigInt(s)));
  for (let s = BigInt(start); ; s++) {
    if (local.has(s)) continue;
    if (!(await isUsed(s))) return s;
  }
}

// ------------------------------------------------------------------ time estimates

/** Expected rho work for a level, sqrt(pi n / 4) with n ~ p_b ~ 2^b. */
export const expectedOps = (bits) => Math.sqrt((Math.PI * 2 ** bits) / 4);

/** Expected seconds for `bits` at `opsPerSecond`. */
export const estimateSolveSeconds = (bits, opsPerSecond) => expectedOps(bits) / opsPerSecond;

function erfc(x) {
  // Numerical Recipes erfcc, |error| < 1.2e-7
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
    t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}

/**
 * Expected remaining work of a rho run that has done `ops` of mean `expected` without
 * finishing. Rho's running time is close to Rayleigh distributed, so the remainder never
 * reaches zero: E[T − x | T > x] = σ·sqrt(π/2)·e^(x²/2σ²)·erfc(x/(σ√2)), σ = mean·sqrt(2/π).
 * Also returns the 90th percentile of the remainder.
 */
export function remainingWork(ops, expected) {
  const sigma = expected * Math.sqrt(2 / Math.PI);
  const u = ops / (sigma * Math.SQRT2);
  let mean;
  if (u < 5) mean = sigma * Math.sqrt(Math.PI / 2) * Math.exp(u * u) * erfc(u);
  else mean = sigma * sigma / Math.max(ops, 1); // asymptotic, avoids exp overflow
  // P(T > x + r | T > x) = exp(-((x+r)² - x²)/(2σ²)) = 0.1  ->  (x+r)² = x² + 2σ² ln 10
  const p90 = Math.sqrt(ops * ops + 2 * sigma * sigma * Math.log(10)) - ops;
  return { mean, p90 };
}
