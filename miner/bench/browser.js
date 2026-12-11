// Browser benchmark. Functions are also exposed on window.bench for scripted runs.
import { makeSpec, expectedWork } from '../src/spec.js';
import { WasmEngine, loadWasmModule } from '../src/engines/wasm-engine.js';
import { WebGpuEngine, getGpuDevice } from '../src/engines/webgpu-engine.js';
import { Miner } from '../src/miner.js';
import { Curve, normalizeInstance } from '../src/curve.js';
import { randBelow } from '../src/bigint.js';

const logEl = document.getElementById('log');
const log = (s) => { logEl.textContent += s + '\n'; console.log(s); };
const curves = (await (await fetch('../testdata/curves.json')).json()).curves;
const curve = (bits) => curves.find((c) => c.bits === bits);
const wasmModule = await loadWasmModule(new URL('../wasm/pq_rho.wasm', import.meta.url));
let device = null;
const gpu = async () => (device ??= await getGpuDevice());
const rnd = (n, cnt) => Array.from({ length: cnt }, () => ({ a: 1n + randBelow(n - 1n), b: 1n + randBelow(n - 1n) }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function randomInstance(bits) {
  const c = normalizeInstance(curve(bits));
  const k = 1n + randBelow(c.n - 1n);
  const P = new Curve(c).mul(k, { x: c.gx, y: c.gy });
  return { inst: { ...c, px: P.x, py: P.y }, k };
}

/** Run the same walks K steps on GPU and WASM; compare every walk and the DP sets. */
async function gpuCheck(bits = 64, { NT = 256, M = 8, steps = 200, dpBits = 4, chunk = 50 } = {}) {
  const c = curve(bits);
  const spec = makeSpec(c, { dpBits });
  const walks = rnd(BigInt(c.n), NT * M);
  const g = await WebGpuEngine.create(spec, walks, { device: await gpu(), M, wasmModule });
  const w = await WasmEngine.create(spec, { module: wasmModule });
  w.addWalks(walks);
  const dg = [], dw = [];
  for (let i = 0; i < steps; i += chunk) { dg.push(...(await g.run(chunk))); dw.push(...w.run(chunk)); }
  const key = (d) => `${d.x},${d.a},${d.b}`;
  const sg = new Set(dg.map(key)), sw = new Set(dw.map(key));
  const sameDps = sg.size === sw.size && [...sw].every((k) => sg.has(k));
  const gw = await g.debugWalks(), ww = w.exportWalks();
  let mism = 0;
  for (let i = 0; i < ww.length; i++) if (gw[i].a !== ww[i].a || gw[i].b !== ww[i].b) mism++;
  const res = { bits, walks: NT * M, steps, dps: dw.length, gpuDps: dg.length, sameDps, walkMismatches: mism, gpuStats: g.getStats(), wasmStats: w.getStats() };
  g.destroy();
  log('check ' + JSON.stringify(res, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  return res;
}

async function gpuRate(bits, { NT = 8192, M = 16, steps = 64, wg = 64, seconds = 3 } = {}) {
  const c = curve(bits);
  const spec = makeSpec(c, { dpBits: 20 });
  const g = await WebGpuEngine.create(spec, rnd(BigInt(c.n), NT * M), { device: await gpu(), M, wg, wasmModule });
  await g.run(4);
  let ops = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < seconds * 1000) { await g.run(steps); ops += NT * M * steps; }
  const dt = (performance.now() - t0) / 1000;
  const r = { engine: 'webgpu', bits, L: spec.L, NT, M, wg, steps, opsPerSec: Math.round(ops / dt), compileMs: Math.round(g.compileMs) };
  g.destroy();
  log(JSON.stringify(r));
  return r;
}

async function wasmRate(bits, { threads = 1, walksPerThread = 512, seconds = 3 } = {}) {
  const c = curve(bits);
  const m = new Miner(c, { engine: 'wasm', threads, walksPerThread, dpBits: 20, wasmModule });
  const p = m.solve();
  await sleep(1000);
  const o0 = m.ops, t0 = performance.now();
  await sleep(seconds * 1000);
  const rate = (m.ops - o0) / ((performance.now() - t0) / 1000);
  m.stop(); await p; m.destroy();
  const r = { engine: 'wasm', bits, threads, opsPerSec: Math.round(rate) };
  log(JSON.stringify(r));
  return r;
}

async function solve(bits, engine = 'wasm', { threads = navigator.hardwareConcurrency, gpuWalks = 65536, M = 16, dpBits } = {}) {
  const { inst, k } = randomInstance(bits);
  const opts = { engine, threads, wasmModule, gpuWalks, dpBits };
  if (engine === 'webgpu' || engine === 'hybrid') opts.createGpuEngine = async (spec, walks) => WebGpuEngine.create(spec, walks, { device: await gpu(), M, wasmModule });
  const t0 = performance.now();
  const r = await new Miner(inst, opts).solve();
  const s = (performance.now() - t0) / 1000;
  const out = { bits, engine, gpuWalks: engine === 'wasm' ? 0 : gpuWalks, dpBits: r.dpBits, threads: engine === 'webgpu' ? 0 : threads, seconds: +s.toFixed(3), ops: r.ops, opsOverExpected: +(r.ops / expectedWork(inst.n)).toFixed(2), correct: r.k === k };
  log('solve ' + JSON.stringify(out));
  return out;
}

async function rates() {
  const res = [];
  for (const b of [48, 64, 80, 96, 128, 256]) res.push(await wasmRate(b, { threads: 1 }));
  for (const b of [64, 96, 128]) res.push(await wasmRate(b, { threads: navigator.hardwareConcurrency }));
  for (const b of [48, 64, 80, 96, 128, 256]) res.push(await gpuRate(b));
  return res;
}

async function solveSeries() {
  const res = [];
  for (const b of [40, 44, 48, 52]) res.push(await solve(b, 'wasm', { threads: 1 }));
  for (const b of [48, 52, 56, 60]) res.push(await solve(b, 'wasm'));
  return res;
}

window.bench = { gpuCheck, gpuRate, wasmRate, solve, rates, solveSeries, log };
document.getElementById('b-check').onclick = () => gpuCheck();
document.getElementById('b-rates').onclick = () => rates();
document.getElementById('b-solve').onclick = () => solveSeries();
log('ready: ' + navigator.userAgent + ' threads=' + navigator.hardwareConcurrency + ' webgpu=' + !!navigator.gpu);
