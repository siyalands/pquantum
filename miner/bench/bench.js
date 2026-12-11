// Node benchmark: group operations per second per engine and field size, and
// wall-clock solve times on fresh random instances.
//
// usage: node bench/bench.js [rates|solve|all] [--quick]
// writes bench/results-node.json

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import { makeSpec, expectedWork } from '../src/spec.js';
import { JsEngine } from '../src/engines/js-engine.js';
import { WasmEngine } from '../src/engines/wasm-engine.js';
import { Miner } from '../src/miner.js';
import { Curve, normalizeInstance } from '../src/curve.js';
import { randBelow } from '../src/bigint.js';

const curves = JSON.parse(readFileSync(new URL('../testdata/curves.json', import.meta.url))).curves;
const curve = (bits) => curves.find((c) => c.bits === bits);
const mode = process.argv[2] ?? 'all';
const quick = process.argv.includes('--quick');
const outFile = new URL('./results-node.json', import.meta.url);
const results = existsSync(outFile) ? JSON.parse(readFileSync(outFile)) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const threadsAll = os.availableParallelism?.() ?? os.cpus().length;

results.machine = { cpu: os.cpus()[0].model, logicalCpus: threadsAll, node: process.version, platform: `${process.platform} ${os.release()}`, memGB: Math.round(os.totalmem() / 2 ** 30) };
const save = () => writeFileSync(outFile, JSON.stringify(results, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));

function randomInstance(bits) {
  const c = normalizeInstance(curve(bits));
  const k = 1n + randBelow(c.n - 1n);
  const P = new Curve(c).mul(k, { x: c.gx, y: c.gy });
  return { inst: { ...c, px: P.x, py: P.y }, k };
}

async function engineRate(E, bits, walks, seconds) {
  const c = curve(bits);
  const spec = makeSpec(c, { dpBits: 20 });
  const n = BigInt(c.n);
  const e = await E.create(spec);
  e.addWalks(Array.from({ length: walks }, () => ({ a: 1n + randBelow(n - 1n), b: 1n + randBelow(n - 1n) })));
  e.run(2);
  // many short chunks: the max approximates the uncontended speed when other
  // processes share the machine; the median is what you get under that load
  const chunk = Math.max(1, Math.round(E === JsEngine ? 1 : 30000 / walks * 8));
  const rates = [];
  const t0 = performance.now();
  while (performance.now() - t0 < seconds * 1000) {
    const t = performance.now();
    e.run(chunk);
    rates.push((chunk * walks) / ((performance.now() - t) / 1000));
  }
  rates.sort((a, b) => a - b);
  return { opsPerSec: Math.round(rates[Math.floor(rates.length * 0.9)]), medianOpsPerSec: Math.round(rates[rates.length >> 1]), samples: rates.length };
}

async function minerRate(bits, threads, seconds) {
  const m = new Miner(curve(bits), { engine: 'wasm', threads, walksPerThread: 512, dpBits: 24 });
  const p = m.solve();
  await sleep(1200);
  const o0 = m.ops, t0 = performance.now();
  await sleep(seconds * 1000);
  const rate = (m.ops - o0) / ((performance.now() - t0) / 1000);
  m.stop();
  await p;
  m.destroy();
  return Math.round(rate);
}

async function rates() {
  const sec = quick ? 1 : 2.5;
  results.rates = [];
  const push = (r) => { results.rates.push(r); console.log(JSON.stringify(r)); save(); };
  for (const bits of [40, 64, 96, 128, 256]) push({ engine: 'js', threads: 1, bits, ...(await engineRate(JsEngine, bits, 64, sec)), load: os.loadavg()[0] });
  for (const bits of [40, 48, 56, 64, 72, 80, 88, 96, 100, 128, 160, 192, 256]) push({ engine: 'wasm', threads: 1, bits, ...(await engineRate(WasmEngine, bits, 512, sec)), load: os.loadavg()[0] });
  for (const walks of [64, 256, 1024, 4096]) push({ engine: 'wasm', threads: 1, bits: 64, walksPerThread: walks, ...(await engineRate(WasmEngine, 64, walks, sec)), load: os.loadavg()[0] });
  for (const bits of [48, 64, 80, 96, 128]) {
    for (const threads of [1, 2, 4, 6, 8, threadsAll]) {
      if (quick && threads !== threadsAll) continue;
      push({ engine: 'wasm', threads, bits, opsPerSec: await minerRate(bits, threads, quick ? 2 : 4), load: os.loadavg()[0] });
    }
  }
}

async function solveSeries(label, threads, sizes, reps) {
  for (const bits of sizes) {
    const runs = [];
    for (let i = 0; i < reps(bits); i++) {
      const { inst, k } = randomInstance(bits);
      const t0 = performance.now();
      const r = await new Miner(inst, { engine: 'wasm', threads, walksPerThread: threads === 1 ? 256 : 512 }).solve();
      const s = (performance.now() - t0) / 1000;
      if (r.k !== k) throw new Error('wrong solution');
      runs.push({ seconds: +s.toFixed(3), opsOverExpected: +(r.ops / expectedWork(inst.n)).toFixed(3), dps: r.stats.dps });
    }
    const mean = runs.reduce((a, r) => a + r.seconds, 0) / runs.length;
    const ratio = runs.reduce((a, r) => a + r.opsOverExpected, 0) / runs.length;
    const row = { label, engine: 'wasm', threads, bits, load: +os.loadavg()[0].toFixed(1), reps: runs.length, meanSeconds: +mean.toFixed(3), minSeconds: Math.min(...runs.map((r) => r.seconds)), maxSeconds: Math.max(...runs.map((r) => r.seconds)), meanOpsOverExpected: +ratio.toFixed(3), runs };
    results.solves.push(row);
    console.log(JSON.stringify({ ...row, runs: undefined }));
    save();
  }
}

async function solves() {
  results.solves = [];
  const q = quick ? 0.34 : 1;
  await solveSeries('1 core', 1, [32, 36, 40, 44, 48, 50, 52, 54], (b) => Math.max(1, Math.round((b <= 44 ? 20 : b <= 50 ? 8 : 5) * q)));
  await solveSeries('all cores', threadsAll, [48, 52, 56, 60, 62, 64, 66], (b) => Math.max(1, Math.round((b <= 56 ? 8 : b <= 62 ? 4 : b <= 64 ? 3 : 2) * q)));
}

if (mode === 'rates' || mode === 'all') await rates();
if (mode === 'solve' || mode === 'all') await solves();
save();
console.log('wrote', outFile.pathname);
