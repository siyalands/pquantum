// Distinguished-point table. Finds the collision, solves for k and verifies it
// with the BigInt reference before returning it.
//
// Storage is binary: each DP is 3L u32 words (x, A, B; standard form, little-endian
// limbs) in one growable Uint32Array, indexed by a Map keyed on the low 53 bits of x.
// BigInts are only created on a key collision, so the table keeps up with GPU DP rates.

import { Curve, normalizeInstance, verifySolution } from './curve.js';
import { mod, modInv, toLimbs, fromLimbs } from './bigint.js';
import { limbCount } from './spec.js';

export class Collector {
  constructor(instance) {
    this.inst = normalizeInstance(instance);
    this.curve = new Curve(this.inst);
    this.L = limbCount(this.inst);
    this.rec = 3 * this.L;
    this.words = new Uint32Array(this.rec * 1024);
    this.count = 0;
    this.index = new Map(); // key -> record index (or array of indices on rare key clashes)
    this.stats = { added: 0, duplicates: 0, useless: 0, badDps: 0, collisions: 0 };
  }

  get size() {
    return this.count;
  }

  /** Reference check that A*G + B*P has x-coordinate x. */
  checkDp(x, a, b) {
    const { curve, inst } = this;
    const Q = curve.add(curve.mul(a, { x: inst.gx, y: inst.gy }), curve.mul(b, { x: inst.px, y: inst.py }));
    return Q !== null && Q.x === x;
  }

  keyOf(buf, off) {
    return this.L === 1 ? buf[off] : buf[off] + (buf[off + 1] & 0x1fffff) * 4294967296;
  }

  sameX(buf, off, i) {
    const o = i * this.rec;
    for (let q = 0; q < this.L; q++) if (this.words[o + q] !== buf[off + q]) return false;
    return true;
  }

  push(buf, off) {
    if ((this.count + 1) * this.rec > this.words.length) {
      const w = new Uint32Array(this.words.length * 2);
      w.set(this.words);
      this.words = w;
    }
    this.words.set(buf.subarray(off, off + this.rec), this.count * this.rec);
    return this.count++;
  }

  record(i) {
    const o = i * this.rec, L = this.L;
    return { x: fromLimbs(this.words, o, L), a: fromLimbs(this.words, o + L, L), b: fromLimbs(this.words, o + 2 * L, L) };
  }

  /** Add one DP given as 3L words at buf[off..]. Returns the verified k or null. */
  addRaw(buf, off = 0) {
    this.stats.added++;
    const key = this.keyOf(buf, off);
    const slot = this.index.get(key);
    if (slot === undefined) {
      this.index.set(key, this.push(buf, off));
      return null;
    }
    const list = Array.isArray(slot) ? slot : [slot];
    const hit = list.find((i) => this.sameX(buf, off, i));
    if (hit === undefined) { // different x with the same 53-bit key
      list.push(this.push(buf, off));
      this.index.set(key, list);
      return null;
    }
    const L = this.L;
    const prev = this.record(hit);
    const x = prev.x, a = fromLimbs(buf, off + L, L), b = fromLimbs(buf, off + 2 * L, L);
    if (prev.a === a && prev.b === b) { this.stats.duplicates++; return null; }
    if (prev.b === b) { this.stats.useless++; return null; }
    this.stats.collisions++;
    const { n } = this.inst;
    // both DPs are the same canonical point: prev.a + prev.b k = a + b k (mod n)
    const k = mod((prev.a - a) * modInv(b - prev.b, n), n);
    if (verifySolution(this.inst, k)) return k;
    const kn = mod(-k, n); // defensive: representations off by a sign
    if (verifySolution(this.inst, kn)) return kn;
    // one of the two records is corrupt (engine bug): keep whichever checks out
    this.stats.badDps++;
    if (!this.checkDp(x, prev.a, prev.b) && this.checkDp(x, a, b)) this.words.set(buf.subarray(off, off + this.rec), hit * this.rec);
    return null;
  }

  /** Add every DP in a raw buffer (3L words each). Returns k or null. */
  addAll(buf) {
    for (let off = 0; off + this.rec <= buf.length; off += this.rec) {
      const k = this.addRaw(buf, off);
      if (k !== null) return k;
    }
    return null;
  }

  /** Add a DP {x, a, b} (BigInts). Returns the verified solution k, or null. */
  add({ x, a, b }) {
    const L = this.L;
    const buf = new Uint32Array(3 * L);
    toLimbs(x, L, buf, 0);
    toLimbs(a, L, buf, L);
    toLimbs(b, L, buf, 2 * L);
    return this.addRaw(buf, 0);
  }

  /** JSON-able: array of "x,a,b" hex strings (no 0x). */
  serialize(from = 0) {
    const out = new Array(Math.max(0, this.count - from));
    for (let i = from; i < this.count; i++) {
      const r = this.record(i);
      out[i - from] = r.x.toString(16) + ',' + r.a.toString(16) + ',' + r.b.toString(16);
    }
    return out;
  }

  /** Load DPs; returns a solution if the loaded set already contains a collision. */
  load(entries) {
    let k = null;
    for (const e of entries) {
      const [x, a, b] = e.split(',').map((s) => BigInt('0x' + s));
      const r = this.add({ x, a, b });
      if (r !== null) k = r;
    }
    return k;
  }
}

/** Convert DP objects [{x,a,b}] to raw words. */
export function dpsToRaw(dps, L) {
  const buf = new Uint32Array(3 * L * dps.length);
  dps.forEach((d, i) => {
    toLimbs(d.x, L, buf, 3 * L * i);
    toLimbs(d.a, L, buf, 3 * L * i + L);
    toLimbs(d.b, L, buf, 3 * L * i + 2 * L);
  });
  return buf;
}
