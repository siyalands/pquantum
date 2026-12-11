// Lock derivation, order proof, solution check and commit: docs/SPEC.md sections 4-7 and 13.
// Plain BigInt. This module is the miner's reference: every value it produces is compared
// with sim/results/lock_vectors.json by test/lock.test.js, and every solution is re-checked
// with verifyLock() (a mirror of the contract's check) before the miner returns it.

import { mod, modPow, bitLength, isProbablePrime, toBig } from './bigint.js';
import { keccak256, hexToBytes, bytesToHex } from './keccak.js';
import { Curve } from './curve.js';
import { PRIMES_HEX } from './primes.js';

// ------------------------------------------------------------------ constants (SPEC 3.1, 4.2)

export const MIN_BITS = 40;
export const MAX_BITS = 256;
export const MR_ROUNDS = 16;
export const EMBED_MAX = 32;
export const LEVEL_UNIT = 240;

const tagOf = (s) => keccak256(new TextEncoder().encode(s));
/** Domain tags: keccak256 of the ASCII strings of SPEC 4.2 (as 32-byte arrays). */
export const TAGS = Object.freeze({
  TAG_ROOT: tagOf('lock.v1.root'),
  TAG_B: tagOf('lock.v1.b'),
  TAG_G: tagOf('lock.v1.g'),
  TAG_P: tagOf('lock.v1.p'),
  TAG_MR: tagOf('lock.v1.mr'),
  TAG_COMMIT: tagOf('lock.v1.commit'),
  TAG_SEED: tagOf('lock.v1.seed'),
  TAG_SEED_FALLBACK: tagOf('lock.v1.seed.fallback'),
});

const PRIMES = PRIMES_HEX.map((h) => BigInt(h));

/** p_b of SPEC 4.3. Throws BadLevel outside 40..256. */
export function primeOf(level) {
  level = Number(level);
  if (!Number.isInteger(level) || level < MIN_BITS || level > MAX_BITS) throw new LockError('BadLevel', 'level ' + level);
  return PRIMES[level - MIN_BITS];
}

export class LockError extends Error {
  constructor(code, detail) {
    super(code + (detail ? ': ' + detail : ''));
    this.code = code;
    this.detail = detail;
  }
}

// ------------------------------------------------------------------ hashing (SPEC 4.1)

const U256 = (1n << 256n) - 1n;

function word(x) {
  if (x instanceof Uint8Array) {
    if (x.length !== 32) throw new Error('bytes32 word must be 32 bytes');
    return x;
  }
  x = toBig(x);
  if (x < 0n || x > U256) throw new Error('word out of range');
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) { out[i] = Number(x & 0xffn); x >>= 8n; }
  return out;
}

/** H(w1..wm) = keccak256(abi.encode(w1..wm)), every word static (uint256 / bytes32 / address). */
export function H(...words) {
  const buf = new Uint8Array(32 * words.length);
  words.forEach((w, i) => buf.set(word(w), 32 * i));
  return keccak256(buf);
}

/** U(x): bytes32 as a big-endian uint256. */
export function U(bytes) {
  let x = 0n;
  for (const b of bytes) x = (x << 8n) | BigInt(b);
  return x;
}

/** Address (hex string, any case) to a uint160 BigInt. */
export function addressToBig(addr) {
  if (typeof addr === 'bigint') return addr;
  const b = hexToBytes(addr);
  if (b.length !== 20) throw new Error('address must be 20 bytes: ' + addr);
  return U(b);
}

export const hex32 = (bytes) => bytesToHex(bytes);
export const toHex = (x) => '0x' + toBig(x).toString(16);

// ------------------------------------------------------------------ SPEC 5: derivation

/**
 * root = H(TAG_ROOT, chainId, collection, miner, level, serial, counter).
 * @returns {Uint8Array} 32 bytes
 */
export function lockRoot({ chainId, collection, miner, level, serial, counter }) {
  checkUint(serial, 64, 'serial');
  checkUint(counter, 64, 'counter');
  return H(TAGS.TAG_ROOT, toBig(chainId), addressToBig(collection), addressToBig(miner), toBig(level), toBig(serial), toBig(counter));
}

function checkUint(v, bits, name) {
  const x = toBig(v);
  if (x < 0n || x >= 1n << BigInt(bits)) throw new Error(`${name} does not fit uint${bits}`);
}

export const curveB = (root, p) => U(H(TAGS.TAG_B, root)) % p;
/** b = 0 and b = ±2 (singular for a = −3) are BadCurve. */
export const bOk = (b, p) => b !== 0n && b !== 2n && b !== p - 2n;

/** hashToCurve of SPEC 5: x from the tag, increment until x³ − 3x + b is a square; y = rhs^((p+1)/4). */
export function hashToCurve(tag, root, b, p) {
  let x = U(H(tag, root)) % p;
  const a = p - 3n, e = (p + 1n) / 4n;
  for (let inc = 0; ; inc++) {
    const rhs = (x * x * x + a * x + b) % p;
    const y = modPow(rhs, e, p);
    if ((y * y) % p === rhs) return { x, y, increments: inc };
    x = (x + 1n) % p;
  }
}

/**
 * Everything about a lock that does not need the order: p, a, b, G, P, root.
 * Throws LockError('BadCurve') for a degenerate b, LockError('BadLevel') for a bad level.
 * withPoints = false skips G and P (cheap pre-check while searching counters).
 */
export function deriveLock(params, { withPoints = true } = {}) {
  const p = primeOf(params.level);
  const root = lockRoot(params);
  const b = curveB(root, p);
  const lock = { p, a: p - 3n, b, root, degenerate: !bOk(b, p) };
  if (!withPoints) return lock;
  if (lock.degenerate) throw new LockError('BadCurve', 'b degenerate');
  const G = hashToCurve(TAGS.TAG_G, root, b, p);
  const P = hashToCurve(TAGS.TAG_P, root, b, p);
  return { ...lock, gx: G.x, gy: G.y, gIncrements: G.increments, px: P.x, py: P.y, pIncrements: P.increments };
}

// ------------------------------------------------------------------ SPEC 6: order proof

export const mrBase = (n, i) => 2n + (U(H(TAGS.TAG_MR, n, BigInt(i))) % (n - 3n));

/** Miller-Rabin exactly as the contract runs it (SPEC 6.3): 16 bases derived from n. */
export function isPrimeSpec(n) {
  n = toBig(n);
  if (n < 5n || (n & 1n) === 0n) return false; // the contract only calls it with odd n >= 2^38
  let d = n - 1n, s = 0;
  while ((d & 1n) === 0n) { d >>= 1n; s++; }
  next: for (let i = 0; i < MR_ROUNDS; i++) {
    let x = modPow(mrBase(n, i), d, n);
    if (x === 1n || x === n - 1n) continue;
    for (let r = 1; r < s; r++) {
      x = (x * x) % n;
      if (x === n - 1n) continue next;
    }
    return false;
  }
  return true;
}

/** SPEC 6.2: t = |n − (p+1)|, u = t >> 1, r = t & 1; u < 2^128 and u(u + r) < p (t² <= 4p). */
export function hasseOk(n, p) {
  const t = n > p + 1n ? n - (p + 1n) : p + 1n - n;
  const u = t >> 1n, r = t & 1n;
  return u < 1n << 128n && u * (u + r) < p;
}

/** SPEC 6.4: p^i mod n != 1 for i = 1..EMBED_MAX. */
export function embedOk(n, p) {
  let x = 1n;
  const pm = p % n;
  for (let i = 0; i < EMBED_MAX; i++) {
    x = (x * pm) % n;
    if (x === 1n) return false;
  }
  return true;
}

/**
 * Order checks 6.1-6.5 for a derived lock. Returns null if the contract would accept n,
 * else a short reason. `strict` also requires n to pass an independent strong primality
 * test (so the miner never relies on a composite that happens to fool the 16 hash bases).
 */
export function orderProblem(lock, n, { strict = true } = {}) {
  const { p } = lock;
  n = toBig(n);
  if ((n & 1n) === 0n) return 'n even';
  if (n === p) return 'n = p (anomalous)';
  if (!hasseOk(n, p)) return 'outside the Hasse interval';
  if (!embedOk(n, p)) return 'embedding degree <= 32';
  if (!isPrimeSpec(n)) return 'not prime (contract Miller-Rabin)';
  if (strict && !isProbablePrime(n, 24)) return 'not prime (strong test)';
  const E = new Curve(lock);
  if (E.mul(n, { x: lock.gx, y: lock.gy }) !== null) return 'n*G != O';
  return null;
}

// ------------------------------------------------------------------ SPEC 7: solution, commit; SPEC 13 seeds

export const commitOf = (root, k) => H(TAGS.TAG_COMMIT, root, toBig(k));
export const seedFrom = (commit, blockhash) => H(TAGS.TAG_SEED, commit, typeof blockhash === 'string' ? hexToBytes(blockhash) : blockhash);
export const seedFallback = (commit) => H(TAGS.TAG_SEED_FALLBACK, commit);

/**
 * Mirror of the contract's lock check (SPEC 5-7, the order of sim/lock_reference.py verify()).
 * params: {chainId, collection, miner, level, serial, counter}; n, k: BigInt-ish.
 * Returns {error: null | 'BadLevel' | 'BadCurve' | 'BadOrder' | 'BadSolution', detail, lock?, commit?}.
 * Never throws for bad inputs.
 */
export function verifyLock(params, n, k) {
  let lock;
  try {
    primeOf(params.level);
  } catch {
    return { error: 'BadLevel', detail: 'level' };
  }
  try {
    lock = deriveLock(params, { withPoints: false });
  } catch (e) {
    return { error: 'BadLevel', detail: String(e.message) };
  }
  const { p } = lock;
  if (lock.degenerate) return { error: 'BadCurve', detail: 'b degenerate' };
  n = toBig(n); k = toBig(k);
  if ((n & 1n) === 0n || n === p || !hasseOk(n, p)) return { error: 'BadOrder', detail: 'parity / anomalous / Hasse' };
  if (!(k > 0n && k < n)) return { error: 'BadSolution', detail: 'k out of range' };
  if (!embedOk(n, p)) return { error: 'BadOrder', detail: 'embedding degree' };
  if (!isPrimeSpec(n)) return { error: 'BadOrder', detail: 'not prime' };
  lock = deriveLock(params);
  const E = new Curve(lock);
  const G = { x: lock.gx, y: lock.gy };
  if (E.mul(n, G) !== null) return { error: 'BadOrder', detail: 'n*G != O' };
  const Q = E.mul(k, G);
  if (Q === null || Q.x !== lock.px || Q.y !== lock.py) return { error: 'BadSolution', detail: 'k*G != P' };
  return { error: null, detail: 'ok', lock, commit: commitOf(lock.root, k) };
}

/** Solver instance {p, a, b, gx, gy, n, px, py} for the rho engines. */
export function instanceOf(lock, n) {
  return { p: lock.p, a: lock.a, b: lock.b, gx: lock.gx, gy: lock.gy, n: toBig(n), px: lock.px, py: lock.py };
}

/** Expected number of counters tried per lock (SPEC 18: about 1.575 * bits). */
export const expectedCounters = (level) => 1.575 * Number(level);

export { bitLength, mod };
