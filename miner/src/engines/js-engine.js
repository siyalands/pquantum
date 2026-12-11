// Reference engine: plain JavaScript BigInt. Bit-identical walk to the WASM
// and WebGPU engines (same Montgomery representation, same jump/DP/cycle rules),
// so DPs from any engine can share one table. Slow; used for cross-checks.

import { Curve, normalizeInstance } from '../curve.js';
import { mod, modInv, randBelow, toBig } from '../bigint.js';
import { INDEX_BITS } from '../spec.js';
import { dpsToRaw } from '../collector.js';

const MASK64 = (1n << 64n) - 1n;
const SENT = MASK64;

export class JsEngine {
  static async create(spec, opts = {}) {
    return new JsEngine(spec, opts);
  }

  constructor(spec, { rng } = {}) {
    this.name = 'js';
    const inst = normalizeInstance(spec.instance);
    this.inst = inst;
    this.curve = new Curve(inst);
    const p = inst.p;
    this.p = p;
    this.n = inst.n;
    this.R = (1n << BigInt(32 * spec.L)) % p;
    this.Rinv = modInv(this.R, p);
    this.halfp1 = (p + 1n) / 2n;
    this.rmask = BigInt(spec.r - 1);
    this.dmask = (1n << BigInt(spec.dpBits)) - 1n;
    this.dshift = BigInt(INDEX_BITS);
    this.maxLen = 2 ** Math.max(6, Math.min(62, spec.dpBits + 4));
    this.rng = rng ?? ((n) => 1n + randBelow(n - 1n));
    this.G = { x: inst.gx, y: inst.gy };
    this.P = { x: inst.px, y: inst.py };
    this.tc = spec.table.c.map(toBig);
    this.td = spec.table.d.map(toBig);
    this.tx = [];
    this.ty = [];
    for (let j = 0; j < spec.r; j++) {
      // spec: if c_j G + d_j P is infinity, use d_j + 1 (repeat)
      let Q = this.curve.add(this.curve.mul(this.tc[j], this.G), this.curve.mul(this.td[j], this.P));
      for (let g = 0; Q === null; g++) {
        if (g > 4) throw new Error('degenerate table point');
        this.td[j] = (this.td[j] + 1n) % this.n;
        Q = this.curve.add(this.curve.mul(this.tc[j], this.G), this.curve.mul(this.td[j], this.P));
      }
      this.tx.push(this.toM(Q.x));
      this.ty.push(this.toM(Q.y));
    }
    this.L = spec.L;
    this.walks = [];
    this.stats = { steps: 0, esc2: 0, esc4: 0, restarts: 0, dps: 0 };
  }

  toM(x) { return (x * this.R) % this.p; }
  fromM(x) { return (x * this.Rinv) % this.p; }
  mul(a, b) { return (a * b * this.Rinv) % this.p; }

  canon(w) {
    if (w.y >= this.halfp1) {
      w.y = this.p - w.y;
      w.a = w.a === 0n ? 0n : this.n - w.a;
      w.b = w.b === 0n ? 0n : this.n - w.b;
    }
    return w;
  }

  // point (std) + coefficients -> walk record in Montgomery form, canonical
  rep(Q, a, b) {
    return this.canon({ x: this.toM(Q.x), y: this.toM(Q.y), a, b });
  }

  start(a, b) {
    const Q = this.curve.add(this.curve.mul(a, this.G), this.curve.mul(b, this.P));
    return Q === null ? null : this.rep(Q, a, b);
  }

  newWalk(r) {
    return { ...r, h1: SENT, h2: SENT, h3: SENT, len: 0, force: -1 };
  }

  addWalks(pairs) {
    for (const { a, b } of pairs) {
      const r = this.start(toBig(a), toBig(b));
      if (r === null) throw new Error('start point is infinity');
      this.walks.push(this.newWalk(r));
    }
    return this.walks.length;
  }

  restart(i) {
    this.stats.restarts++;
    for (;;) {
      const r = this.start(this.rng(this.n), this.rng(this.n));
      if (r) { this.walks[i] = this.newWalk(r); return; }
    }
  }

  // unbatched, unforced step used by cycle escape (in std coordinates)
  step1(w) {
    const j = Number(w.x & this.rmask);
    const Q = this.curve.add({ x: this.fromM(w.x), y: this.fromM(w.y) }, { x: this.fromM(this.tx[j]), y: this.fromM(this.ty[j]) });
    if (Q === null) return null;
    return this.rep(Q, mod(w.a + this.tc[j], this.n), mod(w.b + this.td[j], this.n));
  }

  escape(q1, l) {
    let best = q1, cur = q1;
    for (let t = 1; t < l; t++) {
      cur = this.step1(cur);
      if (cur === null) return null;
      if (cur.x < best.x) best = cur;
    }
    const D = this.curve.dbl({ x: this.fromM(best.x), y: this.fromM(best.y) });
    if (D === null) return null;
    return this.rep(D, mod(2n * best.a, this.n), mod(2n * best.b, this.n));
  }

  run(steps) {
    const { p, n } = this;
    const W = this.walks, m = W.length;
    const dps = [];
    const dx = new Array(m), pre = new Array(m), jj = new Int32Array(m);
    const one = this.R;
    for (let s = 0; s < steps; s++) {
      let acc = one;
      for (let i = 0; i < m; i++) {
        const w = W[i];
        const j = w.force >= 0 ? w.force : Number((w.x & MASK64) & this.rmask);
        jj[i] = j;
        let d = this.tx[j] - w.x;
        if (d < 0n) d += p;
        if (d === 0n) { d = one; jj[i] = -1; }
        dx[i] = d;
        pre[i] = acc;
        acc = this.mul(acc, d);
      }
      // inverse in Montgomery domain: (acc)^-1 * R^2
      let inv = (modInv(acc, p) * ((this.R * this.R) % p)) % p;
      for (let i = m - 1; i >= 0; i--) {
        const ii = this.mul(inv, pre[i]);
        inv = this.mul(inv, dx[i]);
        const j = jj[i];
        if (j < 0) { this.restart(i); continue; }
        const w = W[i];
        w.force = -1;
        const lam = this.mul(mod(this.ty[j] - w.y, p), ii);
        const x3 = mod(this.mul(lam, lam) - w.x - this.tx[j], p);
        const y3 = mod(this.mul(lam, mod(w.x - x3, p)) - w.y, p);
        let a3 = w.a + this.tc[j]; if (a3 >= n) a3 -= n;
        let b3 = w.b + this.td[j]; if (b3 >= n) b3 -= n;
        const nr = this.canon({ x: x3, y: y3, a: a3, b: b3 });
        const lo = nr.x & MASK64;
        if (lo === w.h1 || lo === w.h3) {
          const l = lo === w.h1 ? 2 : 4;
          if (l === 2) this.stats.esc2++; else this.stats.esc4++;
          const e = this.escape(nr, l);
          if (e === null) { this.restart(i); continue; }
          w.x = e.x; w.y = e.y; w.a = e.a; w.b = e.b;
          w.h1 = w.h2 = w.h3 = SENT;
        } else {
          w.h3 = w.h2; w.h2 = w.h1; w.h1 = w.x & MASK64;
          w.x = nr.x; w.y = nr.y; w.a = nr.a; w.b = nr.b;
        }
        w.len++;
        if ((((w.x & MASK64) >> this.dshift) & this.dmask) === 0n) {
          dps.push({ x: this.fromM(w.x), a: w.a, b: w.b });
          w.force = Number(w.a & this.rmask);
          w.len = 0;
        } else if (w.len > this.maxLen) {
          this.restart(i);
        }
      }
      this.stats.steps += m;
    }
    this.stats.dps += dps.length;
    return dps;
  }

  runRaw(steps) {
    return dpsToRaw(this.run(steps), this.L);
  }

  exportWalks() {
    return this.walks.map((w) => ({ a: w.a, b: w.b }));
  }

  clearWalks() {
    this.walks = [];
  }

  /** Current walk points in standard form (for cross-engine tests). */
  debugWalks() {
    return this.walks.map((w) => ({ x: this.fromM(w.x), y: this.fromM(w.y), a: w.a, b: w.b }));
  }

  getStats() {
    return { ...this.stats, walks: this.walks.length };
  }

  destroy() {}
}
