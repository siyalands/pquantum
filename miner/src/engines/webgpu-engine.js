// WebGPU engine (prototype). Same walk as the js/wasm engines, bit for bit.
//
// Field elements are 2L limbs of 16 bits held in u32 (WGSL has no 64-bit ints and
// no mul-hi; 16x16 products plus carries fit in 32 bits). With 2L 16-bit limbs the
// Montgomery radix is 2^(32L), the same as the CPU engines, so point coordinates
// are identical numbers on CPU and GPU.
//
// Each GPU thread owns M walks and does Montgomery's simultaneous inversion across
// them: one field inversion (Fermat) per thread per step, ~3 extra muls per walk.
// Walk state lives in a storage buffer laid out struct-of-arrays (word f of walk w
// at f*NW + w) so neighbouring threads read neighbouring words.
// Distinguished points (and restart requests) are appended to an output buffer
// through an atomic counter and read back after each dispatch.
//
// Start points, the jump table, and restarts are computed on the CPU by a helper
// WasmEngine and uploaded.

import { WasmEngine } from './wasm-engine.js';
import { fromLimbs, toBig, modInv, randBelow } from '../bigint.js';
import { normalizeInstance } from '../curve.js';
import { INDEX_BITS } from '../spec.js';

const lim16 = (x, NL) => {
  const out = [];
  for (let i = 0; i < NL; i++) { out.push(Number(x & 0xffffn)); x >>= 16n; }
  return out;
};
const farr = (x, NL) => `F(${lim16(x, NL).map((v) => v + 'u').join(', ')})`;

export function wgslSource({ inst, L, M, NT, dpBits, r, wg }) {
  const { p, n, a } = inst;
  const NL = 2 * L;
  const R = (1n << BigInt(32 * L)) % p;
  const one = R;
  const am = (a * R) % p;
  const halfp1 = (p + 1n) / 2n;
  let pinv = 1n;
  for (let i = 0; i < 6; i++) pinv = (pinv * (2n - p * pinv)) & 0xffffn;
  pinv = (0x10000n - pinv) & 0xffffn;
  const pm2 = p - 2n;
  const ebits = pm2.toString(2).length;
  const dmask = (1n << BigInt(dpBits)) - 1n;
  const maxLen = 2 ** Math.max(6, Math.min(31, dpBits + 4));
  if (dpBits + 4 > 31) throw new Error("webgpu engine supports dpBits <= 27");
  const NF = 4 * L + 9;
  const hi = NL >= 4;
  return /* wgsl */ `
alias F = array<u32, ${NL}>;
const NL: u32 = ${NL}u;
const L: u32 = ${L}u;
const M: u32 = ${M}u;
const NT: u32 = ${NT}u;
const NW: u32 = ${NT * M}u;
const P = ${farr(p, NL)};
const NN = ${farr(n, NL)};
const HALF = ${farr(halfp1, NL)};
const ONE = ${farr(one, NL)};
const AM = ${farr(am, NL)};
const PM2 = ${farr(pm2, NL)};
const PINV: u32 = ${pinv}u;
const RMASK: u32 = ${r - 1}u;
const DSH: u32 = ${INDEX_BITS}u;
const DMLO: u32 = ${Number(dmask & 0xffffffffn)}u;
const DMHI: u32 = ${Number(dmask >> 32n)}u;
const MAXLEN: u32 = ${maxLen}u;
const NOF: u32 = 0xffffffffu;
const SENT: u32 = 0xffffffffu;
const FX: u32 = 0u; const FY: u32 = ${L}u; const FA: u32 = ${2 * L}u; const FB: u32 = ${3 * L}u;
const FH1: u32 = ${4 * L}u; const FH2: u32 = ${4 * L + 2}u; const FH3: u32 = ${4 * L + 4}u;
const FLEN: u32 = ${4 * L + 6}u; const FFORCE: u32 = ${4 * L + 7}u; const FSTAT: u32 = ${4 * L + 8}u;
const ENT: u32 = ${1 + 3 * L}u;

struct Params { steps: u32, cap: u32, ebits: u32, p1: u32 };
@group(0) @binding(0) var<storage, read_write> W: array<u32>;
@group(0) @binding(1) var<storage, read> T: array<u32>;
@group(0) @binding(2) var<storage, read_write> CNT: array<atomic<u32>, 4>;
@group(0) @binding(3) var<storage, read_write> OUT: array<u32>;
@group(0) @binding(4) var<uniform> prm: Params;

struct Rep { x: F, y: F, a: F, b: F };
struct Opt { r: Rep, ok: bool };

fn isZero(a: F) -> bool { for (var i = 0u; i < NL; i++) { if (a[i] != 0u) { return false; } } return true; }
fn feq(a: F, b: F) -> bool { for (var i = 0u; i < NL; i++) { if (a[i] != b[i]) { return false; } } return true; }
fn geq(a: F, b: F) -> bool {
  for (var k = 0u; k < NL; k++) { let i = NL - 1u - k; if (a[i] != b[i]) { return a[i] > b[i]; } }
  return true;
}
fn subRaw(a: F, b: F) -> F {
  var r: F; var br = 0u;
  for (var i = 0u; i < NL; i++) { let s = a[i] + 0x10000u - b[i] - br; r[i] = s & 0xffffu; br = 1u - (s >> 16u); }
  return r;
}
fn addRaw(a: F, b: F) -> F {
  var r: F; var c = 0u;
  for (var i = 0u; i < NL; i++) { let s = a[i] + b[i] + c; r[i] = s & 0xffffu; c = s >> 16u; }
  return r;
}
fn addmod(a: F, b: F, m: F) -> F {
  var r: F; var c = 0u;
  for (var i = 0u; i < NL; i++) { let s = a[i] + b[i] + c; r[i] = s & 0xffffu; c = s >> 16u; }
  if (c != 0u || geq(r, m)) { r = subRaw(r, m); }
  return r;
}
fn submod(a: F, b: F, m: F) -> F {
  var r = subRaw(a, b);
  if (!geq(a, b)) { r = addRaw(r, m); }
  return r;
}
fn negmod(a: F, m: F) -> F { if (isZero(a)) { return a; } return subRaw(m, a); }

fn mmul(a: F, b: F) -> F {
  var t: array<u32, ${NL + 2}>;
  for (var i = 0u; i < NL; i++) {
    let bi = b[i];
    var c = 0u;
    for (var j = 0u; j < NL; j++) { let s = t[j] + a[j] * bi + c; t[j] = s & 0xffffu; c = s >> 16u; }
    let s0 = t[NL] + c; t[NL] = s0 & 0xffffu; t[NL + 1u] = s0 >> 16u;
    let m = (t[0] * PINV) & 0xffffu;
    var s = t[0] + m * P[0]; c = s >> 16u;
    for (var j = 1u; j < NL; j++) { s = t[j] + m * P[j] + c; t[j - 1u] = s & 0xffffu; c = s >> 16u; }
    s = t[NL] + c; t[NL - 1u] = s & 0xffffu; t[NL] = t[NL + 1u] + (s >> 16u);
  }
  var r: F;
  for (var i = 0u; i < NL; i++) { r[i] = t[i]; }
  if (t[NL] != 0u || geq(r, P)) { r = subRaw(r, P); }
  return r;
}
// The loop bound comes from a uniform (prm.ebits == EBITS) on purpose: with a
// constant bound the Metal compiler fully unrolls it and crashes (XPC interrupted).
fn finv(a: F) -> F {
  var r = ONE;
  for (var k = i32(prm.ebits) - 1; k >= 0; k--) {
    r = mmul(r, r);
    let rm = mmul(r, a);
    if (((PM2[u32(k) / 16u] >> (u32(k) % 16u)) & 1u) == 1u) { r = rm; }
  }
  return r;
}
fn lo32(x: F) -> u32 { return x[0] | (x[1] << 16u); }
fn hi32(x: F) -> u32 { ${hi ? 'return x[2] | (x[3] << 16u);' : 'return 0u;'} }

fn ld(w: u32, f: u32) -> F {
  var r: F;
  for (var i = 0u; i < L; i++) { let v = W[(f + i) * NW + w]; r[2u * i] = v & 0xffffu; r[2u * i + 1u] = v >> 16u; }
  return r;
}
fn st(w: u32, f: u32, v: F) { for (var i = 0u; i < L; i++) { W[(f + i) * NW + w] = v[2u * i] | (v[2u * i + 1u] << 16u); } }
fn ldT(j: u32, f: u32) -> F {
  var r: F;
  let base = j * 4u * L + f;
  for (var i = 0u; i < L; i++) { let v = T[base + i]; r[2u * i] = v & 0xffffu; r[2u * i + 1u] = v >> 16u; }
  return r;
}

fn canon(r: Rep) -> Rep {
  var o = r;
  if (geq(o.y, HALF)) { o.y = negmod(o.y, P); o.a = negmod(o.a, NN); o.b = negmod(o.b, NN); }
  return o;
}

// unbatched, unforced step (cycle escape only)
fn step1(r: Rep) -> Opt {
  var o: Opt;
  let j = lo32(r.x) & RMASK;
  let tx = ldT(j, 0u); let ty = ldT(j, L);
  if (feq(tx, r.x)) { o.ok = false; return o; }
  let lam = mmul(submod(ty, r.y, P), finv(submod(tx, r.x, P)));
  let x3 = submod(submod(mmul(lam, lam), r.x, P), tx, P);
  let y3 = submod(mmul(lam, submod(r.x, x3, P)), r.y, P);
  o.r = canon(Rep(x3, y3, addmod(r.a, ldT(j, 2u * L), NN), addmod(r.b, ldT(j, 3u * L), NN)));
  o.ok = true;
  return o;
}
fn escape(q1: Rep, l: u32) -> Opt {
  var best = q1; var cur = q1; var o: Opt;
  for (var t = 1u; t < l; t++) {
    let s = step1(cur);
    if (!s.ok) { o.ok = false; return o; }
    cur = s.r;
    if (!geq(cur.x, best.x)) { best = cur; }
  }
  if (isZero(best.y)) { o.ok = false; return o; }
  let x2 = mmul(best.x, best.x);
  let num = addmod(addmod(addmod(x2, x2, P), x2, P), AM, P);
  let lam = mmul(num, finv(addmod(best.y, best.y, P)));
  let x3 = submod(submod(mmul(lam, lam), best.x, P), best.x, P);
  let y3 = submod(mmul(lam, submod(best.x, x3, P)), best.y, P);
  o.r = canon(Rep(x3, y3, addmod(best.a, best.a, NN), addmod(best.b, best.b, NN)));
  o.ok = true;
  return o;
}

fn emit(kind: u32, w: u32, r: Rep) {
  let idx = atomicAdd(&CNT[0], 1u);
  if (idx >= prm.cap) { return; }
  let base = idx * ENT;
  OUT[base] = w | (kind << 31u);
  var one1: F;
  one1[0] = 1u;
  let xs = mmul(r.x, one1); // out of Montgomery form
  for (var i = 0u; i < L; i++) {
    OUT[base + 1u + i] = xs[2u * i] | (xs[2u * i + 1u] << 16u);
    OUT[base + 1u + L + i] = r.a[2u * i] | (r.a[2u * i + 1u] << 16u);
    OUT[base + 1u + 2u * L + i] = r.b[2u * i] | (r.b[2u * i + 1u] << 16u);
  }
}
fn needRestart(w: u32, why: u32) { W[FSTAT * NW + w] = 1u; var z: Rep; emit(1u, w | (why << 28u), z); }

@compute @workgroup_size(${wg})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let t = gid.x;
  if (t >= NT) { return; }
  var pre: array<F, ${M}>;
  var dxs: array<F, ${M}>;
  var js: array<u32, ${M}>;
  for (var s = 0u; s < prm.steps; s++) {
    var acc = ONE;
    for (var k = 0u; k < M; k++) {
      let w = k * NT + t;
      var j = NOF;
      var d = ONE;
      if (W[FSTAT * NW + w] == 0u) {
        let x = ld(w, FX);
        let f = W[FFORCE * NW + w];
        j = select(lo32(x) & RMASK, f, f != NOF);
        d = submod(ldT(j, 0u), x, P);
        if (isZero(d)) { d = ONE; j = NOF; needRestart(w, 1u); }
      }
      js[k] = j; dxs[k] = d; pre[k] = acc;
      acc = mmul(acc, d);
    }
    var inv = finv(acc);
    for (var kk = 0u; kk < M; kk++) {
      let k = M - 1u - kk;
      let ii = mmul(inv, pre[k]);
      inv = mmul(inv, dxs[k]);
      let j = js[k];
      if (j == NOF) { continue; }
      let w = k * NT + t;
      W[FFORCE * NW + w] = NOF;
      let x = ld(w, FX); let y = ld(w, FY);
      let tx = ldT(j, 0u); let ty = ldT(j, L);
      let lam = mmul(submod(ty, y, P), ii);
      let x3 = submod(submod(mmul(lam, lam), x, P), tx, P);
      let y3 = submod(mmul(lam, submod(x, x3, P)), y, P);
      var nr = canon(Rep(x3, y3, addmod(ld(w, FA), ldT(j, 2u * L), NN), addmod(ld(w, FB), ldT(j, 3u * L), NN)));
      let lo = lo32(nr.x); let hi = hi32(nr.x);
      let h1 = (lo == W[FH1 * NW + w]) && (hi == W[(FH1 + 1u) * NW + w]);
      let h3 = (lo == W[FH3 * NW + w]) && (hi == W[(FH3 + 1u) * NW + w]);
      if (h1 || h3) {
        let e = escape(nr, select(4u, 2u, h1));
        atomicAdd(&CNT[select(2u, 1u, h1)], 1u);
        if (!e.ok) { needRestart(w, 2u); continue; }
        nr = e.r;
        for (var q = 0u; q < 6u; q++) { W[(FH1 + q) * NW + w] = SENT; }
      } else {
        W[FH3 * NW + w] = W[FH2 * NW + w]; W[(FH3 + 1u) * NW + w] = W[(FH2 + 1u) * NW + w];
        W[FH2 * NW + w] = W[FH1 * NW + w]; W[(FH2 + 1u) * NW + w] = W[(FH1 + 1u) * NW + w];
        W[FH1 * NW + w] = lo32(x); W[(FH1 + 1u) * NW + w] = hi32(x);
      }
      st(w, FX, nr.x); st(w, FY, nr.y); st(w, FA, nr.a); st(w, FB, nr.b);
      let len = W[FLEN * NW + w] + 1u;
      let l2 = lo32(nr.x); let h2 = hi32(nr.x);
      let dlo = (l2 >> DSH) | (h2 << (32u - DSH));
      let dhi = h2 >> DSH;
      if ((dlo & DMLO) == 0u && (dhi & DMHI) == 0u) {
        emit(0u, w, nr);
        W[FFORCE * NW + w] = nr.a[0] & RMASK;
        W[FLEN * NW + w] = 0u;
      } else if (len > MAXLEN) {
        W[FLEN * NW + w] = len;
        needRestart(w, 3u);
      } else {
        W[FLEN * NW + w] = len;
      }
    }
  }
}
`;
}

export const MAX_GPU_LIMBS = 6;

export class UnsupportedError extends Error {
  constructor(msg) { super(msg); this.name = 'UnsupportedError'; }
}

export async function getGpuDevice() {
  if (typeof navigator === 'undefined' || !navigator.gpu) throw new Error('WebGPU not available');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('no WebGPU adapter');
  return adapter.requestDevice({
    requiredLimits: {
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
      maxBufferSize: adapter.limits.maxBufferSize,
    },
  });
}

export class WebGpuEngine {
  /**
   * walks: array of {a, b} (resume), or a number = how many fresh walks to start
   * (cheap arithmetic-progression starts). The count must be a multiple of M.
   * opts: { device, M = 16, wg = 64, wasmModule }
   */
  /**
   * Known issue: at L = 8 (p > 192 bits) the cycle-escape path diverges from the CPU
   * engines on Apple Metal (field arithmetic itself tests exact). Not needed for
   * browser-sized locks, so the engine is limited to L <= 6 and dpBits <= 27.
   * Returns null if the spec is supported, else the reason.
   */
  static unsupported(spec) {
    if (!(spec.L >= 1 && spec.L <= MAX_GPU_LIMBS)) return `webgpu engine supports fields up to ${32 * MAX_GPU_LIMBS} bits (L <= ${MAX_GPU_LIMBS}), got L = ${spec.L}`;
    if (spec.dpBits + 4 > 31) return 'webgpu engine supports dpBits <= 27';
    return null;
  }

  static async create(spec, walks, opts = {}) {
    // refuse unsupported sizes before touching the GPU, so callers can fall back cleanly
    const why = WebGpuEngine.unsupported(spec);
    if (why) throw new UnsupportedError(why);
    const count = typeof walks === 'number' ? walks : walks.length;
    const M = opts.M ?? 16;
    if (count % M) throw new Error('walk count must be a multiple of M');
    const device = opts.device ?? (await getGpuDevice());
    const helper = await WasmEngine.create(spec, { module: opts.wasmModule });
    const e = new WebGpuEngine(spec, device, helper, count / M, M, opts.wg ?? 64);
    await e.init(walks);
    return e;
  }

  constructor(spec, device, helper, NT, M, wg) {
    this.name = 'webgpu';
    this.spec = spec;
    this.device = device;
    this.helper = helper;
    this.inst = normalizeInstance(spec.instance);
    this.L = spec.L;
    this.NT = NT;
    this.M = M;
    this.NW = NT * M;
    this.wg = wg;
    this.NF = 4 * this.L + 9;
    this.ENT = 1 + 3 * this.L;
    const R = (1n << BigInt(32 * this.L)) % this.inst.p;
    this.Rinv = modInv(R, this.inst.p);
    this.stats = { steps: 0, esc2: 0, esc4: 0, restarts: 0, dps: 0, walks: this.NW };
    this.cap = 0;
    this.ebits = (this.inst.p - 2n).toString(2).length;
  }

  async init(walks) {
    const { device, L, NW, NF } = this;
    // start points and table from the wasm helper
    if (typeof walks === 'number') {
      const n = this.inst.n, r = () => 1n + randBelow(n - 1n);
      this.helper.addWalksSeq(walks, { a0: r(), b0: r(), ca: r(), cb: r() });
    } else {
      this.helper.addWalks(walks);
    }
    const st = this.helper.exportStateRaw();
    this.helper.clearWalks();
    const table = this.helper.exportTableRaw();
    const Wd = new Uint32Array(NF * NW);
    for (let w = 0; w < NW; w++) this.packWalk(Wd, w, st, 4 * L * w);
    const t0 = performance.now();
    const code = wgslSource({ inst: this.inst, L, M: this.M, NT: this.NT, dpBits: this.spec.dpBits, r: this.spec.r, wg: this.wg });
    const module = device.createShaderModule({ code });
    const info = await module.getCompilationInfo();
    const errs = info.messages.filter((m) => m.type === 'error');
    if (errs.length) throw new Error('WGSL: ' + errs.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('\n'));
    this.pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
    this.compileMs = performance.now() - t0;
    const S = GPUBufferUsage;
    this.bufW = device.createBuffer({ size: Wd.byteLength, usage: S.STORAGE | S.COPY_DST | S.COPY_SRC });
    device.queue.writeBuffer(this.bufW, 0, Wd);
    this.bufT = device.createBuffer({ size: table.byteLength, usage: S.STORAGE | S.COPY_DST });
    device.queue.writeBuffer(this.bufT, 0, table);
    this.bufCnt = device.createBuffer({ size: 16, usage: S.STORAGE | S.COPY_DST | S.COPY_SRC });
    this.bufPrm = device.createBuffer({ size: 16, usage: S.UNIFORM | S.COPY_DST });
    this.readCnt = device.createBuffer({ size: 16, usage: S.MAP_READ | S.COPY_DST });
    this.ensureCap(4096);
  }

  packWalk(Wd, w, src, off) {
    const { L, NW } = this;
    for (let f = 0; f < 4 * L; f++) Wd[f * NW + w] = src[off + f];
    for (let q = 0; q < 6; q++) Wd[(4 * L + q) * NW + w] = 0xffffffff; // history = SENT
    Wd[(4 * L + 6) * NW + w] = 0; // len
    Wd[(4 * L + 7) * NW + w] = 0xffffffff; // force = none
    Wd[(4 * L + 8) * NW + w] = 0; // status
  }

  ensureCap(cap) {
    if (cap <= this.cap) return;
    const { device } = this;
    if (this.bufOut) { this.bufOut.destroy(); this.readOut.destroy(); }
    this.cap = cap;
    const bytes = cap * this.ENT * 4;
    this.bufOut = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.readOut = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.bind = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [this.bufW, this.bufT, this.bufCnt, this.bufOut, this.bufPrm].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  }

  /** Run `steps` iterations of every walk. Returns DPs [{x, a, b}] (x standard form). */
  async run(steps) {
    const raw = await this.runRaw(steps);
    const L = this.L, res = [];
    for (let o = 0; o < raw.length; o += 3 * L) res.push({ x: fromLimbs(raw, o, L), a: fromLimbs(raw, o + L, L), b: fromLimbs(raw, o + 2 * L, L) });
    return res;
  }

  /** Like run() but returns DPs as raw words (3L u32 per DP: x, A, B standard form). */
  async runRaw(steps) {
    const { device, NW, L, ENT } = this;
    const expect = Math.ceil((NW * steps) / 2 ** this.spec.dpBits);
    this.ensureCap(Math.max(4096, 2 * expect + 1024));
    device.queue.writeBuffer(this.bufCnt, 0, new Uint32Array(4));
    device.queue.writeBuffer(this.bufPrm, 0, new Uint32Array([steps, this.cap, this.ebits, 0]));
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bind);
    pass.dispatchWorkgroups(Math.ceil(this.NT / this.wg));
    pass.end();
    enc.copyBufferToBuffer(this.bufCnt, 0, this.readCnt, 0, 16);
    device.queue.submit([enc.finish()]);
    await this.readCnt.mapAsync(GPUMapMode.READ);
    const cnt = new Uint32Array(this.readCnt.getMappedRange().slice(0));
    this.readCnt.unmap();
    this.stats.esc2 += cnt[1];
    this.stats.esc4 += cnt[2];
    this.stats.steps += NW * steps;
    const total = cnt[0];
    const got = Math.min(total, this.cap);
    let dps = new Uint32Array(0);
    const restarts = [];
    if (got > 0) {
      const enc2 = device.createCommandEncoder();
      enc2.copyBufferToBuffer(this.bufOut, 0, this.readOut, 0, got * ENT * 4);
      device.queue.submit([enc2.finish()]);
      await this.readOut.mapAsync(GPUMapMode.READ, 0, got * ENT * 4);
      const out = new Uint32Array(this.readOut.getMappedRange(0, got * ENT * 4).slice(0));
      this.readOut.unmap();
      dps = new Uint32Array(got * 3 * L);
      let nd = 0;
      for (let k = 0; k < got; k++) {
        const o = k * ENT;
        const head = out[o];
        if (head >>> 31) { const why = (head >>> 28) & 7; this.stats['restart' + why] = (this.stats['restart' + why] ?? 0) + 1; restarts.push(head & 0x0fffffff); continue; }
        dps.set(out.subarray(o + 1, o + ENT), nd * 3 * L);
        nd++;
      }
      dps = dps.subarray(0, nd * 3 * L);
    }
    if (total > this.cap) for (const w of await this.scanStatus()) restarts.push(w); // overflow: find frozen walks directly
    for (const w of new Set(restarts)) this.restart(w);
    this.stats.dps += dps.length / (3 * L);
    return dps;
  }

  restart(w) {
    const n = this.inst.n;
    this.helper.addWalks([{ a: 1n + randBelow(n - 1n), b: 1n + randBelow(n - 1n) }]);
    const st = this.helper.exportStateRaw();
    this.helper.clearWalks();
    const { NF, NW, device } = this;
    const one = new Uint32Array(NF * 1);
    // pack a single walk into a column, then write each word to its SoA slot
    const tmp = new Uint32Array(NF * NW > 0 ? NF : 0);
    const fake = { L: this.L, NW: 1 };
    WebGpuEngine.prototype.packWalk.call(fake, tmp, 0, st, 0);
    for (let f = 0; f < NF; f++) { one[0] = tmp[f]; device.queue.writeBuffer(this.bufW, (f * NW + w) * 4, one, 0, 1); }
    this.stats.restarts++;
  }

  async readWalkBuffer() {
    const { device } = this;
    const bytes = this.NF * this.NW * 4;
    const rb = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(this.bufW, 0, rb, 0, bytes);
    device.queue.submit([enc.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const Wd = new Uint32Array(rb.getMappedRange().slice(0));
    rb.unmap();
    rb.destroy();
    return Wd;
  }

  async scanStatus() {
    const Wd = await this.readWalkBuffer();
    const res = [];
    const f = (4 * this.L + 8) * this.NW;
    for (let w = 0; w < this.NW; w++) if (Wd[f + w] !== 0) res.push(w);
    return res;
  }

  /** Walk states (A, B) for persistence. Order: walk index. */
  async exportWalks() {
    const Wd = await this.readWalkBuffer();
    const { L, NW } = this;
    const col = new Uint32Array(L);
    const get = (w, f0) => { for (let i = 0; i < L; i++) col[i] = Wd[(f0 + i) * NW + w]; return fromLimbs(col, 0, L); };
    const res = [];
    for (let w = 0; w < NW; w++) res.push({ a: get(w, 2 * L), b: get(w, 3 * L) });
    return res;
  }

  /** Points too (x standard form), for cross-engine tests. */
  async debugWalks() {
    const Wd = await this.readWalkBuffer();
    const { L, NW } = this;
    const col = new Uint32Array(L);
    const get = (w, f0) => { for (let i = 0; i < L; i++) col[i] = Wd[(f0 + i) * NW + w]; return fromLimbs(col, 0, L); };
    const p = this.inst.p;
    const res = [];
    for (let w = 0; w < NW; w++) res.push({ x: (get(w, 0) * this.Rinv) % p, y: (get(w, L) * this.Rinv) % p, a: get(w, 2 * L), b: get(w, 3 * L) });
    return res;
  }

  getStats() {
    return { ...this.stats };
  }

  destroy() {
    for (const b of [this.bufW, this.bufT, this.bufCnt, this.bufPrm, this.readCnt, this.bufOut, this.readOut]) b?.destroy();
  }
}

/**
 * The cross-check rule: before a GPU is trusted with a lock, run the same walks on the GPU
 * and on the wasm engine for `steps` steps (low dpBits so the DP / forced-index path runs)
 * and require identical DP sets and identical walk states. Returns {ok, detail}.
 */
export async function gpuCrossCheck(spec, { device, M = 16, NT = 64, steps = 96, chunk = 32, wasmModule } = {}) {
  const why = WebGpuEngine.unsupported(spec);
  if (why) return { ok: false, detail: why };
  const s = { ...spec, dpBits: 3 };
  const n = normalizeInstance(spec.instance).n;
  const walks = Array.from({ length: NT * M }, () => ({ a: 1n + randBelow(n - 1n), b: 1n + randBelow(n - 1n) }));
  let g;
  try {
    g = await WebGpuEngine.create(s, walks, { device, M, wasmModule });
    const w = await WasmEngine.create(s, { module: wasmModule });
    w.addWalks(walks);
    const key = (d) => `${d.x},${d.a},${d.b}`;
    const dg = new Set(), dw = new Set();
    for (let i = 0; i < steps; i += chunk) {
      for (const d of await g.run(chunk)) dg.add(key(d));
      for (const d of w.run(chunk)) dw.add(key(d));
    }
    const same = dg.size === dw.size && [...dw].every((k) => dg.has(k));
    const gw = await g.exportWalks(), ww = w.exportWalks();
    let mism = 0;
    for (let i = 0; i < ww.length; i++) if (gw[i].a !== ww[i].a || gw[i].b !== ww[i].b) mism++;
    const ok = same && mism === 0 && dw.size > 0;
    return { ok, detail: ok ? `identical: ${dw.size} DPs, ${ww.length} walks` : `mismatch: dps ${dg.size}/${dw.size} same=${same}, walks differing ${mism}` };
  } catch (e) {
    return { ok: false, detail: String(e.message ?? e) };
  } finally {
    g?.destroy();
  }
}

export { toBig };
