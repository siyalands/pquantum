// Reference elliptic-curve arithmetic (BigInt, standard representation).
// Short Weierstrass y^2 = x^3 + a x + b over F_p. Points are {x, y} or null (infinity).
// This file is the source of truth for verification: every solution any engine
// reports is re-checked here before it is returned.

import { mod, modInv, modPow, toBig, bitLength, isProbablePrime, isqrt, toHex } from './bigint.js';
import { keccak256, hexToBytes } from './keccak.js';

export class Curve {
  constructor({ p, a, b }) {
    this.p = toBig(p);
    this.a = mod(toBig(a), this.p);
    this.b = mod(toBig(b), this.p);
  }
  isOnCurve(P) {
    if (P === null) return true;
    const { p, a, b } = this;
    return mod(P.y * P.y - (P.x * P.x * P.x + a * P.x + b), p) === 0n;
  }
  neg(P) {
    return P === null ? null : { x: P.x, y: mod(-P.y, this.p) };
  }
  eq(P, Q) {
    if (P === null || Q === null) return P === Q;
    return P.x === Q.x && P.y === Q.y;
  }
  dbl(P) {
    if (P === null || P.y === 0n) return null;
    const { p, a } = this;
    const l = mod((3n * P.x * P.x + a) * modInv(2n * P.y, p), p);
    const x = mod(l * l - 2n * P.x, p);
    return { x, y: mod(l * (P.x - x) - P.y, p) };
  }
  add(P, Q) {
    if (P === null) return Q;
    if (Q === null) return P;
    const p = this.p;
    if (P.x === Q.x) return P.y === Q.y ? this.dbl(P) : null;
    const l = mod((Q.y - P.y) * modInv(Q.x - P.x, p), p);
    const x = mod(l * l - P.x - Q.x, p);
    return { x, y: mod(l * (P.x - x) - P.y, p) };
  }
  /** k*P using Jacobian coordinates (same formulas as the Solidity verifier). */
  mul(k, P) {
    k = toBig(k);
    if (P === null || k === 0n) return null;
    if (k < 0n) return this.mul(-k, this.neg(P));
    const { p, a } = this;
    let X = 0n, Y = 1n, Z = 0n;
    const dbl = () => {
      if (Z === 0n || Y === 0n) { X = 0n; Y = 1n; Z = 0n; return; }
      const YY = (Y * Y) % p;
      const S = (4n * X * YY) % p;
      const ZZ = (Z * Z) % p;
      const M = (3n * X * X + a * ((ZZ * ZZ) % p)) % p;
      const X3 = mod(M * M - 2n * S, p);
      const Y3 = mod(M * (S - X3) - 8n * YY * YY, p);
      Z = (2n * Y * Z) % p; X = X3; Y = Y3;
    };
    const add = () => {
      if (Z === 0n) { X = P.x; Y = P.y; Z = 1n; return; }
      const ZZ = (Z * Z) % p;
      const H = mod(P.x * ZZ - X, p);
      const R = mod(P.y * ((Z * ZZ) % p) - Y, p);
      if (H === 0n) {
        if (R === 0n) dbl();
        else { X = 0n; Y = 1n; Z = 0n; }
        return;
      }
      const HH = (H * H) % p, HHH = (H * HH) % p, V = (X * HH) % p;
      const X3 = mod(R * R - HHH - 2n * V, p);
      Y = mod(R * (V - X3) - Y * HHH, p);
      X = X3; Z = (Z * H) % p;
    };
    for (let i = bitLength(k) - 1; i >= 0; i--) {
      dbl();
      if ((k >> BigInt(i)) & 1n) add();
    }
    if (Z === 0n) return null;
    const zi = modInv(Z, p), zi2 = (zi * zi) % p;
    return { x: (X * zi2) % p, y: (Y * zi2 * zi) % p };
  }
}

/** Parse an instance (hex/decimal strings, numbers or BigInts) into BigInts. */
export function normalizeInstance(inst) {
  const o = {};
  for (const k of ['p', 'a', 'b', 'gx', 'gy', 'n', 'px', 'py']) {
    if (inst[k] === undefined) throw new Error('instance is missing ' + k);
    o[k] = toBig(inst[k]);
  }
  o.a = mod(o.a, o.p);
  o.b = mod(o.b, o.p);
  return o;
}

export const instanceToJSON = (inst) => Object.fromEntries(Object.entries(normalizeInstance(inst)).map(([k, v]) => [k, toHex(v)]));

/** Full sanity check of an instance. Throws on failure. */
export function validateInstance(instIn) {
  const inst = normalizeInstance(instIn);
  const c = new Curve(inst);
  const G = { x: inst.gx, y: inst.gy }, P = { x: inst.px, y: inst.py };
  if (!isProbablePrime(inst.p)) throw new Error('p is not prime');
  if (!isProbablePrime(inst.n)) throw new Error('n is not prime');
  if (mod(4n * inst.a ** 3n + 27n * inst.b ** 2n, inst.p) === 0n) throw new Error('singular curve');
  if (!c.isOnCurve(G)) throw new Error('G not on curve');
  if (!c.isOnCurve(P)) throw new Error('P not on curve');
  if (c.mul(inst.n, G) !== null) throw new Error('n*G != O');
  // G has prime order n; if n > 4*sqrt(p) the Hasse interval holds a single multiple of n, so #E = n
  if (inst.n <= 4n * isqrt(inst.p) + 4n) throw new Error('n too small to imply #E = n');
  return inst;
}

/** True iff k*G == P exactly. This is the check the contract performs. */
export function verifySolution(instIn, k) {
  const inst = normalizeInstance(instIn);
  k = toBig(k);
  if (k <= 0n || k >= inst.n) return false;
  const Q = new Curve(inst).mul(k, { x: inst.gx, y: inst.gy });
  return Q !== null && Q.x === inst.px && Q.y === inst.py;
}

/**
 * Lock point of a miner address, identical to Lock.sol lockOf():
 * x = keccak256(abi.encodePacked(address)) mod p, then x += 1 until x^3+ax+b is a square;
 * y = rhs^((p+1)/4) (no sign normalisation). Requires p = 3 mod 4.
 */
export function lockOf(address, { p, a, b }) {
  p = toBig(p); a = mod(toBig(a), p); b = mod(toBig(b), p);
  if (p % 4n !== 3n) throw new Error('lockOf needs p = 3 mod 4');
  const addr = hexToBytes(address);
  if (addr.length !== 20) throw new Error('address must be 20 bytes');
  const h = keccak256(addr);
  let x = 0n;
  for (const byte of h) x = (x << 8n) | BigInt(byte);
  x %= p;
  for (;;) {
    const rhs = mod(x * x * x + a * x + b, p);
    const y = modPow(rhs, (p + 1n) / 4n, p);
    if ((y * y) % p === rhs) return { x, y };
    x = (x + 1n) % p;
  }
}

/** Build a solver instance for a miner address on a curve-table entry {p,a,b,gx,gy,n}. */
export function instanceForAddress(curve, address) {
  const P = lockOf(address, curve);
  return normalizeInstance({ ...curve, px: P.x, py: P.y });
}
