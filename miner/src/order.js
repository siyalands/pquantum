// Curve search and group order (SPEC 6 and 18.2): for counter = start, start+1, ...
// derive b, skip degenerate b and curves with a 2-torsion point, count the points of the
// rest by baby-step giant-step over the Hasse interval, keep the first counter whose order
// passes every check of SPEC 6 (contract Miller-Rabin included).
//
// Two order engines with the same algorithm: WasmOrder (rust/src/order.rs, batched affine
// additions) and the BigInt reference countOrderJs. Both return t with (p + 1 − t)·Q = O.

import { isqrt, toLimbs, mod } from './bigint.js';
import { Curve } from './curve.js';
import { deriveLock, hashToCurve, orderProblem, TAGS } from './lock.js';
import { loadWasmModule } from './engines/wasm-engine.js';

export const DEFAULT_MAX_BABY_LOG2 = 21; // 2^21 baby steps: 32 MB hash table per counting thread

/**
 * BSGS parameters for p. m baby steps (about p^(1/4), capped), stride S = 2m + 1,
 * giant index i in [0, imax] covers |t| <= 2 sqrt(p).
 */
export function bsgsParams(p, { maxBabyLog2 = DEFAULT_MAX_BABY_LOG2 } = {}) {
  const s = isqrt(p);
  let m = isqrt(s) + 1n;
  const cap = 1n << BigInt(maxBabyLog2);
  if (m > cap) m = cap;
  const S = 2n * m + 1n;
  const bound = 2n * s + 2n; // >= 2 sqrt(p)
  const imax = bound / S + 1n;
  return { m, S, imax };
}

// ------------------------------------------------------------------ 2-torsion sieve

function polMulMod(f, g, b, p) {
  // product of two polynomials of degree < 3 modulo x^3 - 3x + b
  const c = [0n, 0n, 0n, 0n, 0n];
  for (let i = 0; i < 3; i++) if (f[i]) for (let j = 0; j < 3; j++) c[i + j] += f[i] * g[j];
  // x^3 = 3x - b ; x^4 = 3x^2 - bx
  c[2] += 3n * c[4];
  c[1] += -b * c[4] + 3n * c[3];
  c[0] += -b * c[3];
  return [mod(c[0], p), mod(c[1], p), mod(c[2], p)];
}

/** True iff x^3 - 3x + b has a root in F_p (the curve has a point of order 2, so its order is even). */
export function hasTwoTorsion(b, p) {
  let r = [1n, 0n, 0n], base = [0n, 1n, 0n], e = p;
  while (e > 0n) {
    if (e & 1n) r = polMulMod(r, base, b, p);
    base = polMulMod(base, base, b, p);
    e >>= 1n;
  }
  const trim = (a) => { a = a.slice(); while (a.length && a[a.length - 1] === 0n) a.pop(); return a; };
  const rem = (A, B) => {
    A = A.slice();
    const inv = modInverse(B[B.length - 1], p);
    while (A.length >= B.length) {
      const q = (A[A.length - 1] * inv) % p, sh = A.length - B.length;
      for (let i = 0; i < B.length; i++) A[i + sh] = mod(A[i + sh] - q * B[i], p);
      A = trim(A);
    }
    return A;
  };
  let A = trim([mod(b, p), mod(-3n, p), 0n, 1n]);
  let B = trim([r[0], mod(r[1] - 1n, p), r[2]]); // x^p - x mod f
  while (B.length) [A, B] = [B, rem(A, B)];
  return A.length > 1;
}

function modInverse(a, m) {
  let [r0, r1, s0, s1] = [mod(a, m), m, 1n, 0n];
  while (r1 !== 0n) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; }
  return mod(s0, m);
}

// ------------------------------------------------------------------ order engines

/**
 * BigInt reference BSGS (unbatched, one lane per direction).
 * Returns {status: 'found', t, ops} | {status: 'composite', ops} (ord(Q) <= m) | {status: 'notfound'}.
 */
export function countOrderJs({ p, a, Q }, opts = {}) {
  const E = new Curve({ p, a, b: 0n }); // b is not used by the group law
  const { m, S, imax } = bsgsParams(p, opts);
  if (Q.y === 0n) return { status: 'composite', ops: 0 };
  const baby = new Map(); // x -> [j...]
  let T = Q, ops = 0;
  for (let j = 1n; j <= m; j++) {
    if (T === null) return { status: 'composite', ops };
    const l = baby.get(T.x);
    if (l) l.push(j); else baby.set(T.x, [j]);
    T = E.add(T, Q);
    ops++;
  }
  const SQ = E.mul(S, Q), R = E.mul(p + 1n, Q), nSQ = E.neg(SQ);
  let up = R, dn = R;
  for (let i = 0n; i <= imax; i++) {
    for (const [sign, pt] of [[1n, up], [-1n, dn]]) {
      if (i === 0n && sign === -1n) continue;
      if (pt === null) return { status: 'found', t: sign * i * S, ops };
      for (const j of baby.get(pt.x) ?? []) {
        const jq = E.mul(j, Q);
        if (jq.x !== pt.x) continue;
        const js = jq.y === pt.y ? j : -j;
        return { status: 'found', t: sign * i * S + js, ops };
      }
    }
    up = E.add(up, nSQ);
    dn = E.add(dn, SQ);
    ops += 2;
  }
  return { status: 'notfound', ops };
}

/** WebAssembly BSGS (rust/src/order.rs). One instance per thread; p up to 128 bits. */
export class WasmOrder {
  static async create({ module } = {}) {
    const mod_ = await loadWasmModule(module);
    const inst = await WebAssembly.instantiate(mod_, {});
    return new WasmOrder(inst.exports);
  }
  constructor(exports) { this.x = exports; }

  /** Same contract as countOrderJs. opts: {maxBabyLog2, lanes}. */
  count({ p, a, Q }, opts = {}) {
    const L = Math.ceil(p.toString(2).length / 32);
    if (L > 4) throw new Error('order counting supports p < 2^128');
    if (Q.y === 0n) return { status: 'composite', ops: 0 };
    const { m, S, imax } = bsgsParams(p, opts);
    const lanes = opts.lanes ?? 256;
    const words = 6 * L + 8;
    const ptr = this.x.io_ptr(words);
    let buf = new Uint32Array(this.x.memory.buffer, ptr, words);
    [p, mod(a, p), Q.x, Q.y, p + 1n, S].forEach((v, i) => toLimbs(v, L, buf, i * L));
    buf[6 * L] = Number(m);
    buf[6 * L + 1] = lanes;
    buf[6 * L + 2] = Number(imax & 0xffffffffn);
    buf[6 * L + 3] = Number(imax >> 32n);
    const rc = this.x.order_count(L);
    if (rc < 0) throw new Error('order_count failed ' + rc);
    buf = new Uint32Array(this.x.memory.buffer, this.x.io_addr(), 8);
    const ops = buf[6] + buf[7] * 2 ** 32;
    if (rc === 1) return { status: 'composite', ops };
    if (rc !== 0) return { status: rc === 2 ? 'notfound' : 'badinput', ops };
    const i = BigInt(buf[2]) + (BigInt(buf[3]) << 32n);
    const j = buf[5] ? -BigInt(buf[4]) : BigInt(buf[4]);
    const sign = buf[1] ? -1n : 1n;
    return { status: 'found', t: sign * i * S + j, ops };
  }
}

// ------------------------------------------------------------------ one counter

/**
 * Evaluate one counter. Returns
 *   {counter, ok: true, n, ops} if the curve passes SPEC 6 (strictly: n truly prime), or
 *   {counter, ok: false, reason, ops}.
 * `counter` is a function of params only; `orderEngine` is a WasmOrder or 'js'.
 */
export function evalCounter(params, orderEngine, opts = {}) {
  const lock = deriveLock(params, { withPoints: false });
  const { p, b } = lock;
  if (lock.degenerate) return { counter: params.counter, ok: false, reason: 'degenerate b', ops: 0 };
  if (hasTwoTorsion(b, p)) return { counter: params.counter, ok: false, reason: '2-torsion', ops: 0 };
  const G = hashToCurve(TAGS.TAG_G, lock.root, b, p);
  const Q = { x: G.x, y: G.y };
  const r = orderEngine === 'js' || !orderEngine ? countOrderJs({ p, a: lock.a, Q }, opts) : orderEngine.count({ p, a: lock.a, Q }, opts);
  if (r.status !== 'found') return { counter: params.counter, ok: false, reason: r.status, ops: r.ops };
  const n = p + 1n - r.t;
  const full = { ...lock, gx: G.x, gy: G.y };
  // n*G = O must hold for the t BSGS returned; anything else is an engine bug
  if (new Curve(lock).mul(n, Q) !== null) throw new Error('order engine returned a wrong t at counter ' + params.counter);
  const why = orderProblem(full, n);
  if (why) return { counter: params.counter, ok: false, reason: why, ops: r.ops };
  return { counter: params.counter, ok: true, n, ops: r.ops };
}

/**
 * Sequential search (one thread). params: {chainId, collection, miner, level, serial}.
 * opts: {start = 0, engine: WasmOrder | 'js', onCounter(result), shouldStop()}.
 * Returns {counter, n, tried, counted, ops, ms} or null if stopped.
 */
export async function findCounter(params, opts = {}) {
  const engine = opts.engine ?? (await WasmOrder.create({ module: opts.wasmModule }));
  const t0 = performance.now();
  let tried = 0, counted = 0, ops = 0;
  for (let c = BigInt(opts.start ?? 0); ; c++) {
    if (opts.shouldStop?.()) return null;
    const r = evalCounter({ ...params, counter: c }, engine, opts);
    tried++;
    if (r.ops || r.reason === 'composite') counted++;
    ops += r.ops;
    opts.onCounter?.(r);
    if (r.ok) return { counter: c, n: r.n, tried, counted, ops, ms: performance.now() - t0 };
  }
}
