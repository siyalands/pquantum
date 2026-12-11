// WebAssembly engine: thin wrapper over miner/wasm/pq_rho.wasm (built from miner/rust).
// One engine = one wasm instance = one thread. Run one per Web Worker.

import { toLimbs, fromLimbs, toBig } from '../bigint.js';
import { normalizeInstance } from '../curve.js';
import { nodeImport } from '../env.js';

let cachedModule = null;

/** Compile the module once. `source` may be a WebAssembly.Module, bytes, a URL or a Response. */
export async function loadWasmModule(source) {
  if (source instanceof WebAssembly.Module) return source;
  if (!source && cachedModule) return cachedModule;
  if (!source) source = new URL('../../wasm/pq_rho.wasm', import.meta.url);
  let bytes;
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) bytes = source;
  else if (typeof process !== 'undefined' && process.versions?.node && (source instanceof URL || typeof source === 'string') && String(source).startsWith('file:')) {
    const { readFile } = await nodeImport('node:fs/promises');
    bytes = await readFile(source);
  } else {
    const res = source instanceof Response ? source : await fetch(source);
    bytes = await res.arrayBuffer();
  }
  const mod = await WebAssembly.compile(bytes);
  cachedModule = mod;
  return mod;
}

export class WasmEngine {
  static async create(spec, { module, seed } = {}) {
    const mod = await loadWasmModule(module);
    const { instance } = { instance: await WebAssembly.instantiate(mod, {}) };
    return new WasmEngine(spec, instance, seed);
  }

  constructor(spec, instance, seed) {
    this.name = 'wasm';
    this.x = instance.exports;
    this.L = spec.L;
    const L = this.L;
    const inst = normalizeInstance(spec.instance);
    const words = 7 * L + 2 * L * spec.r;
    const buf = this.io(words);
    ['p', 'n', 'a', 'gx', 'gy', 'px', 'py'].forEach((k, i) => toLimbs(inst[k], L, buf, i * L));
    for (let j = 0; j < spec.r; j++) {
      toLimbs(toBig(spec.table.c[j]), L, buf, 7 * L + 2 * L * j);
      toLimbs(toBig(spec.table.d[j]), L, buf, 7 * L + 2 * L * j + L);
    }
    const s = new Uint32Array(2);
    if (seed === undefined) globalThis.crypto.getRandomValues(s);
    else { s[0] = seed >>> 0; s[1] = Math.floor(seed / 2 ** 32) >>> 0; }
    const rc = this.x.init(L, spec.r, spec.dpBits, s[0], s[1]);
    if (rc !== 0) throw new Error('wasm init failed: ' + rc);
  }

  io(words) {
    const ptr = this.x.io_ptr(words);
    return new Uint32Array(this.x.memory.buffer, ptr, words);
  }

  addWalks(pairs) {
    const L = this.L;
    const buf = this.io(2 * L * pairs.length);
    pairs.forEach(({ a, b }, k) => {
      toLimbs(toBig(a), L, buf, 2 * L * k);
      toLimbs(toBig(b), L, buf, 2 * L * k + L);
    });
    const rc = this.x.add_walks(pairs.length);
    if (rc < 0) throw new Error('add_walks failed: ' + rc);
    return rc;
  }

  /**
   * Add `count` walks cheaply: W_i = W_0 + i*J (one affine addition each), with
   * W_0 = a0 G + b0 P and J = ca G + cb P. Returns nothing; read them back with exportWalks().
   */
  addWalksSeq(count, { a0, b0, ca, cb }) {
    const L = this.L;
    const buf = this.io(4 * L);
    [a0, b0, ca, cb].forEach((v, i) => toLimbs(toBig(v), L, buf, i * L));
    const rc = this.x.add_walks_seq(count);
    if (rc < 0) throw new Error('add_walks_seq failed: ' + rc);
    return rc;
  }

  /** Run `steps` iterations of every walk; returns the distinguished points found. */
  run(steps) {
    const cnt = this.x.run(steps);
    const L = this.L;
    const out = new Uint32Array(this.x.memory.buffer, this.x.out_ptr(), 3 * L * cnt);
    const dps = new Array(cnt);
    for (let k = 0; k < cnt; k++) {
      const o = 3 * L * k;
      dps[k] = { x: fromLimbs(out, o, L), a: fromLimbs(out, o + L, L), b: fromLimbs(out, o + 2 * L, L) };
    }
    return dps;
  }

  /** Raw run: returns a copy of the DP words (3L u32 per DP) without BigInt conversion. */
  runRaw(steps) {
    const cnt = this.x.run(steps);
    return new Uint32Array(this.x.memory.buffer, this.x.out_ptr(), 3 * this.L * cnt).slice();
  }

  exportWalks() {
    const cnt = this.x.export_walks();
    const L = this.L;
    const buf = new Uint32Array(this.x.memory.buffer, this.x.io_addr(), 2 * L * cnt);
    const res = [];
    for (let k = 0; k < cnt; k++) res.push({ a: fromLimbs(buf, 2 * L * k, L), b: fromLimbs(buf, 2 * L * k + L, L) });
    return res;
  }

  /** Raw words: per walk x, y (Montgomery), A, B; 4L u32 each. */
  exportStateRaw() {
    const cnt = this.x.export_state();
    return new Uint32Array(this.x.memory.buffer, this.x.io_addr(), 4 * this.L * cnt).slice();
  }

  /** Raw words: per table entry x, y (Montgomery), c, d; 4L u32 each. */
  exportTableRaw() {
    const cnt = this.x.export_table();
    return new Uint32Array(this.x.memory.buffer, this.x.io_addr(), 4 * this.L * cnt).slice();
  }

  clearWalks() {
    this.x.clear_walks();
  }

  getStats() {
    const s = (i) => this.x.stat(i);
    return { steps: s(0), esc2: s(1), esc4: s(2), restarts: s(3), dps: s(4), walks: this.x.walk_count() };
  }

  destroy() {}
}
