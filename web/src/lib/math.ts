// Integer mirrors of the contract rules the site displays or acts on. Every function cites its SPEC section
// (docs/SPEC.md v1.1). Amounts are bigint (wei, TOKEN base units, Q64.96); levels are plain numbers in units of
// 1/240 bit (they fit easily in a double). Nothing here talks to the chain.

// ------------------------------------------------------------------ constants (SPEC 3)

export const LEVEL_UNIT = 240; // units per bit
export const MIN_BITS = 40;
export const MAX_BITS = 256;
export const MINT_STEP = 60; // units added by a mint (0.25 bit)
export const DECAY_PER_SECOND = 1; // units per second
export const FLOOR_STEP_BITS = 2;
export const IDLE_GRACE = 3600; // s
export const RELIEF_MAX = 480; // units (2 bits)
export const EPOCH0 = 8;
export const PRICE_STEP = 20_000_000_000_000n; // 0.00002 ETH per earlier-epoch token
export const RENT_STEP = 14_000_000_000_000n;
export const HOOK_STEP = 6_000_000_000_000n;
export const BURN_BASE = 1000n * 10n ** 18n;
export const BURN_DELAY = 600; // s
export const Q96 = 1n << 96n;
export const TX_GAS_CAP = 16_777_216n; // EIP-7825 per-transaction gas limit

// ------------------------------------------------------------------ SPEC 10: epochs and price

const bitLength = (x: bigint): number => (x <= 0n ? 0 : x.toString(2).length);

/** epochOf(id) = bitLength(id + 7) − 4 for id ≥ 1; epochOf(0) = 0. */
export function epochOf(id: bigint): number {
  return id >= 1n ? bitLength(id + 7n) - 4 : 0;
}
export const epochSize = (e: number): bigint => 8n << BigInt(e);
export const createdBefore = (e: number): bigint => 8n * ((1n << BigInt(e)) - 1n);

/** priceOf(id): PRICE_EPOCH0 in epoch 0, else PRICE_STEP · createdBefore(epochOf(id)). */
export function priceOf(id: bigint, priceEpoch0: bigint): bigint {
  const e = epochOf(id);
  return e === 0 ? priceEpoch0 : PRICE_STEP * createdBefore(e);
}

/** Where the next mint sits in its epoch. */
export function epochProgress(totalMinted: bigint) {
  const next = totalMinted + 1n;
  const epoch = epochOf(next);
  const start = createdBefore(epoch); // tokens before this epoch
  const size = epochSize(epoch);
  const mintedInEpoch = totalMinted - start;
  const left = size - mintedInEpoch;
  return { epoch, size, mintedInEpoch, left, firstId: start + 1n, lastId: start + size };
}

// ------------------------------------------------------------------ SPEC 9: difficulty controller

export interface ControllerState {
  storedLevel: number; // units
  lastMintTime: number; // unix s
  startBits: number;
}

export const floorUnits = (e: number, startBits: number) => LEVEL_UNIT * Math.min(startBits + FLOOR_STEP_BITS * e, MAX_BITS);
export const floorBits = (e: number, startBits: number) => Math.min(startBits + FLOOR_STEP_BITS * e, MAX_BITS);

export function effFloor(e: number, idle: number, startBits: number): number {
  return Math.max(LEVEL_UNIT * startBits, floorUnits(e, startBits) - Math.min(RELIEF_MAX, Math.max(0, idle - IDLE_GRACE)));
}

/** currentLevel(e, t) in units; t before lastMintTime counts as zero elapsed time (SPEC 9, views). */
export function currentLevel(s: ControllerState, e: number, t: number): number {
  const idle = Math.max(0, Math.floor(t) - s.lastMintTime);
  const decayed = s.storedLevel > idle ? s.storedLevel - idle : 0;
  return Math.max(effFloor(e, idle, s.startBits), decayed);
}

/** ceil(units / 240), 257 while the level is above the table (SPEC 9, A24). */
export function bitsFromUnits(units: number): number {
  const b = Math.ceil(units / LEVEL_UNIT);
  return b > MAX_BITS ? MAX_BITS + 1 : b;
}
export const requiredBits = (s: ControllerState, e: number, t: number) => bitsFromUnits(currentLevel(s, e, t));

/** A lock of `level` bits is accepted iff 240·level ≥ currentLevel (SPEC 8.2 step 6). */
export const levelAccepted = (level: number, units: number) => LEVEL_UNIT * level >= units;

/**
 * Earliest time ≥ now at which a lock of `level` bits is accepted if nobody mints meanwhile.
 * Infinity if never (below START_BITS, or below the relieved floor).
 */
export function acceptedAt(level: number, s: ControllerState, e: number, now: number): number {
  const target = LEVEL_UNIT * level;
  if (currentLevel(s, e, now) <= target) return now;
  let lo = now;
  let hi = now + 1;
  while (currentLevel(s, e, hi) > target) {
    hi = now + 2 * (hi - now);
    if (hi - now > 1e9) return Infinity;
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (currentLevel(s, e, mid) <= target) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Levels to offer for a new lock (ascending). From the required level up to `above` bits more (a larger lock stays
 * valid when others mint first), and, while the level is above the floor and falling (after the opening it starts at
 * LAUNCH_BITS, far above anything a browser breaks), at most `maxBelow` levels between the floor and the required one:
 * a lock below the required level is solved first and minted when the level has fallen to it.
 */
export function levelOptions(required: number, floor: number, above = 6, maxBelow = 8): number[] {
  const lo = Math.max(MIN_BITS, Math.min(floor, required));
  const top = Math.min(MAX_BITS, required);
  const out = new Set<number>();
  const gap = top - lo;
  const step = Math.max(1, Math.ceil(gap / maxBelow));
  for (let b = lo; b < top; b += step) out.add(b);
  const up = gap > maxBelow ? Math.min(above, 2) : above;
  for (let b = Math.max(MIN_BITS, required); b <= Math.min(MAX_BITS, required + up); b++) out.add(b);
  return [...out].sort((a, b) => a - b);
}

/**
 * While the level is falling towards the floor: the level whose lock is ready soonest, counting both the time until
 * the level reaches it (`waitSeconds`, 0 when it is accepted now) and the time to solve it (`solveSeconds`, the
 * 9-in-10 time). Ties go to the smaller lock. Without a speed measurement (`solveSeconds` null) the lowest level.
 */
export function soonestLevel(levels: number[], waitSeconds: (bits: number) => number, solveSeconds: ((bits: number) => number) | null): number | null {
  if (!levels.length) return null;
  const sorted = [...levels].sort((a, b) => a - b);
  if (!solveSeconds) return sorted[0];
  let best = sorted[0];
  let bestT = Infinity;
  for (const b of sorted) {
    const t = Math.max(waitSeconds(b), solveSeconds(b));
    if (t < bestT) { best = b; bestT = t; }
  }
  return best;
}

/** A mint within this many seconds counts as "minting is busy": the level is being pushed up, not falling. */
export const BUSY_WINDOW = 300;
/** Bits above the level now that are suggested while minting is busy, as headroom for mints that arrive while solving. */
export const BUSY_HEADROOM_BITS = 1;
/** Whether somebody minted in the last BUSY_WINDOW seconds. A lock below the level now may then wait for a long time. */
export const mintingBusy = (s: ControllerState, now: number) => s.lastMintTime > 0 && now >= s.lastMintTime && now - s.lastMintTime < BUSY_WINDOW;

/** Seconds until the controller next lowers requiredBits by one, if nobody mints (Infinity at the floor). */
export function nextDropIn(s: ControllerState, e: number, now: number): number {
  const req = requiredBits(s, e, now);
  if (req <= MIN_BITS) return Infinity;
  const t = acceptedAt(req - 1, s, e, now);
  return t === Infinity ? Infinity : t - now;
}

// ------------------------------------------------------------------ SPEC 12: burn reward

/** burnRewardAt(id, minted), TOKEN base units. */
export function burnRewardAt(id: bigint, minted: bigint): bigint {
  const n = epochOf(minted);
  const ei = epochOf(id);
  if (ei > n) return 0n;
  const r = n - ei;
  if (r === 0) return BURN_BASE;
  if (r - 1 >= 256) return 0n;
  const i = epochSize(n) - 1n;
  let a = minted - createdBefore(n) - 1n;
  if (a < 0n) a = 0n;
  if (a > i) a = i;
  return ((BURN_BASE >> BigInt(r - 1)) * (2n * i - a)) / (2n * i);
}

// ------------------------------------------------------------------ SPEC 15: hook, pool

/** feeAt(ts) in bps (SPEC 15.5). */
export function feeAt(ts: number, tradingSince: number, feeBps = 500, decayStartBps = 5000, window = 60): number {
  if (tradingSince === 0 || ts >= tradingSince + window) return feeBps;
  if (ts <= tradingSince) return decayStartBps;
  return feeBps + Math.floor(((decayStartBps - feeBps) * (tradingSince + window - ts)) / window);
}

/** Longest stretch of local time that is added to a block timestamp (see chainTime). */
export const MAX_PROJECTION = 3600; // s

/**
 * Chain time for values the chain computes from block.timestamp (the launch fee): the timestamp of the newest
 * block that was read, plus the local time that has passed since it was read. Only a DIFFERENCE of two local
 * clock readings is used, so a visitor's clock that is slow or fast does not move the result. The elapsed part is
 * clamped to 0..MAX_PROJECTION: a clock set backwards never puts the result before the block, a clock set far
 * forwards moves it by one hour at most. Without a block timestamp the local clock is all there is.
 */
export function chainTime(blockTimestamp: number | null, observedAtLocal: number, localNow: number): number {
  if (blockTimestamp == null) return Math.floor(localNow);
  const elapsed = Math.floor(localNow - observedAtLocal);
  const clamped = Number.isFinite(elapsed) ? Math.min(MAX_PROJECTION, Math.max(0, elapsed)) : 0;
  return blockTimestamp + clamped;
}

/**
 * SPEC 8.2 step 1: a mint needs block.timestamp >= MINT_START. Block timestamps only increase, so once the newest
 * block is at or past MINT_START every later block is too, and a mint sent now cannot revert with NotStarted. The
 * site hands a mint to the wallet only then (and only after the simulation on the pending block passed as well).
 */
export const mintOpenOnChain = (newestBlockTimestamp: number, mintStart: number) => newestBlockTimestamp >= mintStart;

/** capAt(sqrt) in wei (SPEC 15.6). */
export function capAt(liquidity: bigint, sqrtPriceX96: bigint, divisor = 125n): bigint {
  if (liquidity === 0n || sqrtPriceX96 === 0n) return 0n;
  const cap = (liquidity * Q96) / sqrtPriceX96 / divisor;
  if (cap === 0n) return 1n;
  const max = Q96 - 1n;
  return cap < max ? cap : max;
}

/** ETH (currency0) and TOKEN (currency1) held by a full-range position of `liquidity` at `sqrt` (approximate: ignores the range ends). */
export function poolDepth(liquidity: bigint, sqrtPriceX96: bigint): { eth: bigint; token: bigint } {
  if (sqrtPriceX96 === 0n) return { eth: 0n, token: 0n };
  return { eth: (liquidity * Q96) / sqrtPriceX96, token: (liquidity * sqrtPriceX96) / Q96 };
}

/** Price of one whole TOKEN in wei at sqrtPriceX96 (ETH is currency0, so sqrt² = TOKEN per ETH). */
export function weiPerToken(sqrtPriceX96: bigint): bigint {
  if (sqrtPriceX96 === 0n) return 0n;
  return (10n ** 18n * (1n << 192n)) / (sqrtPriceX96 * sqrtPriceX96);
}

/** T = floor(reserve · 10^18 / LAUNCH_PRICE) (SPEC 15.3). */
export const launchTokens = (reserve: bigint, launchPrice: bigint) => (launchPrice === 0n ? 0n : (reserve * 10n ** 18n) / launchPrice);

// ------------------------------------------------------------------ gas policy (SPEC 18.4, 20.1)

/**
 * Mint gas varies between the block it is estimated in and the block it lands in (auto-reveals of older NFTs, the
 * first mint of an epoch, cold storage), and Sepolia mints have used far more than local measurements. Unused gas is
 * refunded, so mints get a generous +50 %.
 */
export const MINT_HEADROOM_PCT = 50n;

/**
 * Gas limit for a mint: the node's estimate plus headroom (never a fixed number), capped at the per-transaction
 * limit. The pool no longer opens inside a mint (it opens only through the permissionless openPool()), so mints near
 * the gate need no extra gas.
 */
export function mintGasLimit(estimate: bigint, headroomPct = MINT_HEADROOM_PCT): bigint {
  const gas = (estimate * (100n + headroomPct)) / 100n;
  return gas > TX_GAS_CAP ? TX_GAS_CAP : gas;
}

/** Generic headroom for every other transaction. */
export function withHeadroom(estimate: bigint, headroomPct = 25n): bigint {
  const g = (estimate * (100n + headroomPct)) / 100n;
  return g > TX_GAS_CAP ? TX_GAS_CAP : g;
}

// ------------------------------------------------------------------ rho work model (miner/src/policy.js)

/** Expected rho work for a level: sqrt(pi · 2^b / 4) curve operations. */
export const expectedOps = (bits: number) => Math.sqrt((Math.PI * 2 ** bits) / 4);
/** 90th percentile of a rho run relative to its mean (Rayleigh model; SPEC 18.5 uses 1.7). */
export const P90_FACTOR = 1.7;
/** 32-bit limbs the engines use for a field of `bits` bits (rate depends on it). */
export const limbsFor = (bits: number) => Math.ceil(bits / 32);
