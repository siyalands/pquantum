// Walk specification shared by every engine (see README "Walk specification").
// A spec is plain JSON so it can be posted to workers and persisted.

import { normalizeInstance, instanceToJSON } from './curve.js';
import { bitLength, be32, bytesToBig, isqrt, toHex } from './bigint.js';
import { keccak256 } from './keccak.js';

export const SPEC_VERSION = 1;
export const TABLE_SIZE = 2048; // r: number of precomputed jump points
export const INDEX_BITS = 11; // log2(TABLE_SIZE)

/** Number of 32-bit limbs; Montgomery radix is R = 2^(32 L). */
export function limbCount(inst) {
  const { p, n } = normalizeInstance(inst);
  return Math.ceil(Math.max(bitLength(p), bitLength(n)) / 32);
}

/** Expected group operations for rho with the negation map: sqrt(pi n / 4). */
export function expectedWork(n) {
  return Math.sqrt((Math.PI * Number(n)) / 4);
}

/**
 * Distinguished-point bits. A DP is found every 2^d steps per walk; collision
 * detection lags by ~walks * 2^d steps, so d is chosen to keep that below
 * work / overheadRatio (default 1/16, about 6% extra time).
 */
export function chooseDpBits(n, walks, overheadRatio = 16) {
  const w = expectedWork(n) / (overheadRatio * walks);
  return Math.max(0, Math.min(40, Math.floor(Math.log2(Math.max(1, w)))));
}

/** Deterministic seed of the jump table: keccak256("PQ-RHO-V1" || p,a,b,gx,gy,n,px,py as 32-byte BE). */
export function tableSeed(inst) {
  const tag = new TextEncoder().encode('PQ-RHO-V1');
  const parts = ['p', 'a', 'b', 'gx', 'gy', 'n', 'px', 'py'].map((k) => be32(inst[k]));
  const buf = new Uint8Array(tag.length + 32 * parts.length);
  buf.set(tag);
  parts.forEach((b, i) => buf.set(b, tag.length + 32 * i));
  return keccak256(buf);
}

/** c_j = keccak(seed || be32(j) || 0x00) mod n, d_j = keccak(seed || be32(j) || 0x01) mod n. */
export function tableScalars(inst, r = TABLE_SIZE) {
  const seed = tableSeed(inst);
  const buf = new Uint8Array(37);
  buf.set(seed);
  const c = [], d = [];
  for (let j = 0; j < r; j++) {
    buf[32] = (j >>> 24) & 0xff; buf[33] = (j >>> 16) & 0xff; buf[34] = (j >>> 8) & 0xff; buf[35] = j & 0xff;
    buf[36] = 0; c.push(bytesToBig(keccak256(buf)) % inst.n);
    buf[36] = 1; d.push(bytesToBig(keccak256(buf)) % inst.n);
  }
  return { c, d };
}

/**
 * makeSpec(instance, { walks, dpBits }) -> JSON spec.
 * `walks` is the total number of parallel walks you expect to run (used only to choose dpBits).
 * Pass dpBits explicitly when resuming so the DP table stays compatible.
 */
export function makeSpec(instIn, { walks = 4096, dpBits } = {}) {
  const inst = normalizeInstance(instIn);
  const L = limbCount(inst);
  if (L > 8) throw new Error('fields above 256 bits are not supported');
  const d = dpBits ?? chooseDpBits(inst.n, walks);
  const { c, d: dd } = tableScalars(inst);
  return {
    version: SPEC_VERSION,
    instance: instanceToJSON(inst),
    L,
    r: TABLE_SIZE,
    dpBits: d,
    table: { c: c.map(toHex), d: dd.map(toHex) },
  };
}

/** Bytes of persisted state per distinguished point (x, A, B in binary). */
export const dpRecordBytes = (L) => 3 * 4 * L;

export { isqrt };
