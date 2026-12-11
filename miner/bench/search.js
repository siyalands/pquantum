// Curve-search overhead per level (SPEC 18.2): time to find a prime-order counter with the
// wasm BSGS on ONE thread, against the expected rho solve time at the same level.
//
//   node bench/search.js [levels...] [--locks N] [--rates-only]
// Writes bench/results-search.json and prints a markdown table.
import os from 'node:os';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { findCounter, WasmOrder } from '../src/order.js';
import { primeOf, expectedCounters } from '../src/lock.js';
import { WasmEngine } from '../src/engines/wasm-engine.js';
import { makeSpec, limbCount } from '../src/spec.js';
import { Miner } from '../src/miner.js';
import { Curve } from '../src/curve.js';
import { randBelow } from '../src/bigint.js';
import { readFileSync as rf } from 'node:fs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? Number(args[i + 1]) : d; };
const levels = args.filter((a) => /^\d+$/.test(a) && args[args.indexOf(a) - 1] !== '--locks').map(Number);
const LEVELS = levels.length ? levels : [40, 44, 48, 52, 54, 56, 60, 64, 68, 72, 76, 80, 84, 88];
const locksFor = (b) => flag('--locks', b <= 64 ? 12 : b <= 76 ? 6 : b <= 84 ? 3 : 2);
const MINERS = ['0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '0x000000000000000000000000000000000000dEaD'];
const out = new URL('./results-search.json', import.meta.url);
const prev = existsSync(out) ? JSON.parse(readFileSync(out)) : { rates: {}, search: {} };

const curves = JSON.parse(rf(new URL('../testdata/curves.json', import.meta.url))).curves;
function instance(bits) {
  const c = curves.find((x) => x.bits === bits);
  const E = new Curve(c);
  const P = E.mul(1n + randBelow(BigInt(c.n) - 1n), { x: BigInt(c.gx), y: BigInt(c.gy) });
  return { ...c, px: P.x, py: P.y };
}

/** wasm rho rate: 1 thread (engine loop) and all threads (Miner with workers), per limb count. */
async function rates() {
  const res = {};
  for (const bits of [64, 96]) {
    const inst = instance(bits);
    const spec = makeSpec(inst, { dpBits: 20 });
    const e = await WasmEngine.create(spec);
    const n = BigInt(inst.n);
    e.addWalks(Array.from({ length: 512 }, () => ({ a: 1n + randBelow(n - 1n), b: 1n + randBelow(n - 1n) })));
    e.runRaw(8);
    const samples = [];
    const tEnd = performance.now() + 4000;
    while (performance.now() < tEnd) { const t0 = performance.now(); e.runRaw(64); samples.push((512 * 64) / ((performance.now() - t0) / 1000)); }
    samples.sort((a, b) => a - b);
    const one = samples[Math.floor(samples.length / 2)];
    const threads = os.cpus().length;
    const m = new Miner(inst, { engine: 'wasm', threads, walksPerThread: 512, dpBits: 24 });
    const p = m.solve();
    await new Promise((r) => setTimeout(r, 1500));
    const o0 = m.ops, t0 = performance.now();
    await new Promise((r) => setTimeout(r, 4000));
    const all = (m.ops - o0) / ((performance.now() - t0) / 1000);
    m.stop(); await p; m.destroy();
    res[limbCount(inst)] = { bits, oneThread: Math.round(one), allThreads: Math.round(all), threads, load: +os.loadavg()[0].toFixed(1) };
    console.log('rate', JSON.stringify(res[limbCount(inst)]));
  }
  return res;
}

const results = { ...prev, machine: `${os.cpus()[0].model}, ${os.cpus().length} threads, node ${process.version}`, date: new Date().toISOString() };
if (!args.includes('--no-rates')) results.rates = await rates();
if (!args.includes('--rates-only')) {
  const eng = await WasmOrder.create();
  for (const level of LEVELS) {
    const n = locksFor(level), rows = [];
    for (let i = 0; i < n; i++) {
      const params = { chainId: 1, collection: '0x00000000000000000000000000000000000c0117', miner: MINERS[i % 3], level, serial: 5000 + i };
      const r = await findCounter(params, { engine: eng });
      rows.push({ counter: Number(r.counter), tried: r.tried, counted: r.counted, ops: r.ops, ms: +r.ms.toFixed(1) });
    }
    const mean = (k) => rows.reduce((s, r) => s + r[k], 0) / rows.length;
    const p = primeOf(level);
    const L = Math.ceil(level / 32);
    const rate = results.rates[L] ?? results.rates[Math.min(3, Math.max(2, L))];
    const solveOps = Math.sqrt((Math.PI * Number(p)) / 4);
    const row = {
      level, locks: n, meanTried: +mean('tried').toFixed(1), expectedTried: +expectedCounters(level).toFixed(0), meanCounted: +mean('counted').toFixed(1),
      meanOps: Math.round(mean('ops')), meanMs: +mean('ms').toFixed(1), maxMs: Math.max(...rows.map((r) => r.ms)),
      solveOps: Math.round(solveOps),
      solveSeconds1: rate ? +(solveOps / rate.oneThread).toFixed(2) : null,
      solveSecondsAll: rate ? +(solveOps / rate.allThreads).toFixed(2) : null,
      load: +os.loadavg()[0].toFixed(1), rows,
    };
    row.searchOverSolve1 = row.solveSeconds1 ? +((row.meanMs / 1000) / row.solveSeconds1).toPrecision(3) : null;
    results.search[level] = row;
    console.log(`| ${level} | ${n} | ${row.meanTried} (${row.expectedTried}) | ${row.meanCounted} | ${row.meanOps.toExponential(2)} | ${row.meanMs} ms (max ${row.maxMs}) | ${row.solveSeconds1} s | ${(100 * row.searchOverSolve1).toPrecision(2)} % | load ${row.load}`);
    writeFileSync(out, JSON.stringify(results, null, 1) + '\n');
  }
}
writeFileSync(out, JSON.stringify(results, null, 1) + '\n');
