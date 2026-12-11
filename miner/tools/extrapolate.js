// Prints the extrapolated solve-time table for BENCHMARK.md from measured rates.
// usage: node tools/extrapolate.js
// Model: expected ops W(b) = sqrt(pi * n / 4) with n ~ 2^b (upper end of a b-bit
// field), time = W / rate(L), rate taken from the measurement with the same limb
// count L = ceil(b / 32). Solve time is random: median ~0.94x, p90 ~1.71x, p99 ~2.42x the mean.

import { readFileSync } from 'node:fs';
import { chooseDpBits } from '../src/spec.js';

const node = JSON.parse(readFileSync(new URL('../bench/results-node.json', import.meta.url)));
const browser = JSON.parse(readFileSync(new URL('../bench/results-browser.json', import.meta.url)));
const L = (b) => Math.ceil(b / 32);

function pick(rows, b) {
  const same = rows.filter((r) => L(r.bits) === L(b));
  if (!same.length) return null;
  same.sort((x, y) => Math.abs(x.bits - b) - Math.abs(y.bits - b));
  return same[0].opsPerSec;
}
const one = node.rates.filter((r) => r.engine === 'wasm' && r.threads === 1 && !r.walksPerThread);
const maxT = Math.max(...node.rates.filter((r) => r.engine === 'wasm').map((r) => r.threads));
const all = node.rates.filter((r) => r.engine === 'wasm' && r.threads === maxT);
// GPU compute rate per L: best dispatch-benchmark rate (L=2: 570 M at 128 steps/dispatch);
// L=3 from the 70-bit end-to-end solve (dispatch benchmark at L=3 was overhead-bound);
// L>=4 from the dispatch benchmark (a lower bound). Setup and DP lag are added separately.
const gpuByL = {};
for (const r of browser.gpuRates) gpuByL[L(r.bits)] = Math.max(gpuByL[L(r.bits)] ?? 0, r.opsPerSec);
for (const s of browser.gpuSolves.filter((s) => s.dpBits >= 14 && s.seconds > 60)) gpuByL[L(s.bits)] = Math.max(gpuByL[L(s.bits)], s.ops / s.seconds);
const gpuRate = (b) => gpuByL[L(b)] ?? null;

const fmt = (s) => {
  if (!isFinite(s)) return '–';
  if (s < 1) return `${(s * 1000).toFixed(0)} ms`;
  if (s < 120) return `${s.toFixed(1)} s`;
  if (s < 7200) return `${(s / 60).toFixed(1)} min`;
  if (s < 172800) return `${(s / 3600).toFixed(1)} h`;
  if (s < 3.15e7 * 2) return `${(s / 86400).toFixed(1)} d`;
  return `${(s / 3.15e7).toFixed(0)} y`;
};
const fmtB = (x) => (x < 1e6 ? `${(x / 1e3).toFixed(0)} kB` : x < 1e9 ? `${(x / 1e6).toFixed(1)} MB` : `${(x / 1e9).toFixed(1)} GB`);

// GPU fixed costs: ~1.5 s setup and collision-detection lag of walks * 2^14 ops (131072 walks)
const GPU_SETUP_S = 1.5, GPU_LAG_OPS = 131072 * 2 ** 14;
// all-core scaling on an idle machine: measured early (12 threads 88.2M vs 1 thread 12.0M at 96 bits)
const QUIET_SCALE = 88.2 / 12.0;
console.log(`| bits | expected ops | 1 core | ${maxT} threads (loaded, measured rate) | ${maxT} threads (idle estimate) | WebGPU | DPs (CPU, ${maxT}×512 walks) | DP table RAM | DP JSON |`);
console.log('|---|---|---|---|---|---|---|---|---|');
for (let b = 40; b <= 100; b += 2) {
  const W = Math.sqrt((Math.PI * 2 ** b) / 4);
  const walks = maxT * 512;
  const d = chooseDpBits(2n ** BigInt(b), walks);
  const dps = W / 2 ** d;
  const ram = dps * (60 + 12 * L(b));
  const json = dps * (3 * Math.ceil(b / 4) + 5);
  const g = gpuRate(b);
  console.log(`| ${b} | ${W.toExponential(2)} | ${fmt(W / pick(one, b))} | ${fmt(W / pick(all, b))} | ${fmt(W / (pick(one, b) * QUIET_SCALE))} | ${g ? fmt(GPU_SETUP_S + (W + GPU_LAG_OPS) / g) : '–'} | ${dps.toExponential(1)} (d=${d}) | ${fmtB(ram)} | ${fmtB(json)} |`);
}
console.log('\nrates used (ops/s):');
for (const b of [40, 64, 72, 96, 100]) console.log(`  b=${b} L=${L(b)}: 1 core ${(pick(one, b) / 1e6).toFixed(1)}M, ${maxT} threads ${(pick(all, b) / 1e6).toFixed(1)}M, gpu ${gpuRate(b) ? (gpuRate(b) / 1e6).toFixed(0) + 'M' : '-'}`);
for (const [label, rate] of [['1 core', (b) => pick(one, b)], [`${maxT} threads loaded`, (b) => pick(all, b)], [`${maxT} threads idle est`, (b) => pick(one, b) * QUIET_SCALE]]) {
  for (const target of [10, 60, 3600]) {
    let best = null;
    for (let b = 30; b <= 128; b++) {
      const r = rate(b);
      if (!r) continue;
      const t = Math.sqrt((Math.PI * 2 ** b) / 4) / r;
      if (t <= target) best = { b, t };
    }
    console.log(`  ${label}: largest bits with mean <= ${target}s: ${best?.b} (${fmt(best?.t)})`);
  }
}
