# Miner benchmark

## Update C1 (2026-12-11): per-lock curves, curve-search overhead, quieter machine

**Conditions.** Same Apple M6 (12 threads), Node v24.11.1. The machine was **much quieter** than for the original
numbers below: load average 3.9–5.3 on 12 cores during the measurements (was 25–43), with contract agents running
`forge` intermittently (2–3 cores) during some runs; each row's load is in `bench/results-search.json`. Quiet-machine
rho rates (`node bench/search.js`, median of 4 s of chunks): **wasm 1 thread 16.4 M ops/s at L = 2 (≤ 64 bits),
11.9 M at L = 3 (65–96 bits); 12 threads 126.5 M at L = 2, 84.9 M at L = 3** (load 4.5–5.3). The loaded table below
had 46.7 M / 30.8 M for 12 threads, so all-core times are ~2.7× shorter than its "loaded" column and close to its
"idle estimate" column.

### Curve search per lock (measured; SPEC 6 / 18.2)

`node bench/search.js`: real SPEC locks (chain 1, vector collection, serials 5000+), smallest valid counter from 0,
**one thread**, wasm BSGS (`rust/src/order.rs`, 256 batched lanes, baby table ≤ 2²¹ entries), 2-torsion sieve, all
contract checks plus a strong primality test. "Solve, 1 thread" = `sqrt(π·p/4)` / the 1-thread rate above; the ratio
compares like with like (one core each). Against an all-core solve divide the solve time by ~7.7; the job API also runs
the search on 4 workers (`searchThreads`), so the ratio stays about the same.

| level | locks | counters tried, mean (SPEC 1.575·b) | curves counted | BSGS ops / lock | search time, mean (max) | solve, 1 thread | search / solve |
|---|---|---|---|---|---|---|---|
| 40 | 12 | 64 (63) | 23 | 3.8e4 | 14 ms (54) | 0.05 s | 29 % |
| 44 | 12 | 77 (69) | 25 | 8.8e4 | 18 ms (34) | 0.22 s | 8 % |
| 48 | 12 | 65 (76) | 23 | 1.6e5 | 21 ms (67) | 0.85 s | 2.4 % |
| 52 | 12 | 78 (82) | 27 | 3.6e5 | 33 ms (104) | 2.9 s | 1.1 % |
| **54** | 12 | 99 (85) | 33 | 6.4e5 | **48 ms** (122) | 5.8 s | **0.8 %** |
| 56 | 12 | 54 (88) | 17 | 4.3e5 | 31 ms (95) | 10.3 s | 0.3 % |
| 60 | 12 | 108 (95) | 36 | 2.2e6 | 128 ms (353) | 57 s | 0.22 % |
| 64 | 12 | 76 (101) | 30 | 3.5e6 | 225 ms (457) | 3.8 min | 0.10 % |
| 68 | 6 | 143 (107) | 50 | 1.2e7 | 0.87 s (2.4) | 20 min | 0.07 % |
| 72 | 6 | 52 (113) | 19 | 8.0e6 | 0.54 s (1.4) | 67 min | 0.013 % |
| 76 | 6 | 48 (120) | 15 | 1.5e7 | 1.0 s (1.9) | 5.6 h | 0.005 % |
| 80 | 3 | 139 (126) | 41 | 6.6e7 | 4.4 s (7.1) | 17 h | 0.007 % |
| 84 | 3 | 92 (132) | 32 | 1.1e8 | 8.0 s (14) | 3.3 d | 0.003 % |
| 88 | 2 | 150 (139) | 54 | 4.0e8 | 33 s (37) | 11.6 d | 0.003 % |
| 96 | 1 | 185 (151) | 64 | 7.2e9 | 13.7 min | 226 d | 0.004 % |

The number of counters per lock is geometric with a long tail (one 80-bit lock in the parallel run below needed 776
counters), so single locks vary by 10× around these means; the mean follows SPEC's 1.575·b. The order-counting rate
is ~10–15 M BSGS steps/s per thread, i.e. the same as a rho step. **Conclusion: from the START level (54) up the
search is below 1 % of the solve, from 60 bits below 0.25 %, from 72 bits below 0.02 %.** At 40–44 bits it is a
noticeable fraction but only 15–20 ms.

Job API, 4 search workers in parallel (`MinerClient`, wall clock incl. worker start, load 8.6–11 with forge running):
64 bits 41–231 ms (4 locks); 80 bits 0.6 / 6.2 / 10.9 s (19 / 448 / 776 counters); 88 bits 5.8 / 20.7 s.

Above 96 bits BSGS becomes slow (baby table capped at 32 MB per worker); SPEC 23 already notes that a kangaroo or SEA
counter would be needed there. The order engine refuses p ≥ 2¹²⁸.

### End-to-end in Node, all 12 threads (job API: search on 4 workers + rho on 12 wasm workers + `verifyLock`)

| level | lock (serial) | wall clock | of which search | solve ops / expected | rate |
|---|---|---|---|---|---|
| 54 | 8000 / 8001 / 8002 | 1.22 / 0.93 / 1.15 s | 33 / 22 / 33 ms | 1.47 / 0.90 / 1.29 | 134–148 M ops/s |
| 60 | 8000 / 8001 | 11.5 / 10.9 s | 33 / 58 ms | 1.53 / 1.41 | 133–137 M ops/s |
| 64 | 8000 | 15.3 s | 56 ms | 0.44 | 123 M ops/s |

(load 6.7–12.4, forge running alongside.) The original loaded table measured 92 s mean at 64 bits; the expected
quiet-machine 64-bit mean is now ~30 s (3.8e9 / 126 M).

### End-to-end in the browser (Chromium pane, WebGPU on Metal, demo page, `engine: 'auto'`)

| lock | engine chosen | search | solve | notes |
|---|---|---|---|---|
| 48 bits | wasm (below `gpu.minBits`) | 14 counters, 0.04 s | 0.4 s | 11 wasm workers |
| 62 bits | hybrid (cross-check passed) | 93 counters, 0.07 s | 3.9 s, 3.2e9 ops (2.1× expected) | ~860 M ops/s: GPU 65 536 walks + 11 wasm workers |
| 70 bits | hybrid | not recorded | 33 s total, 1.6e10 ops (0.53× expected) | page **reloaded mid-solve** at 1.0e10 ops; resumed from IndexedDB (480 k DPs, 71 k walks) and finished; ~495 M ops/s with 5 s checkpoints |

Every solution was re-verified by `verifyLock` before it was stored. Checkpointing a GPU job (all walks read back and
~10⁵ new DPs serialised every few seconds on the page's thread) visibly costs GPU throughput; the library default is
15 s. Hybrid mode (GPU + CPU workers) was previously untested; it is now covered in Node (stand-in GPU lane: solve,
snapshot, resume) and was used for the two browser solves above.

---

# Original benchmark (rho engines, loaded machine)

Everything here was produced by `node bench/bench.js` (raw data: `bench/results-node.json`),
`bench/browser.html` (raw data: `bench/results-browser.json`) and `node tools/extrapolate.js`.
Curves are throwaway prime-order CM test curves (`testdata/curves.json`); the speed of a
group operation depends only on the limb count, so the real table will behave the same.

## Machine and conditions

- Apple M6, 12 cores (2 "Super" + 4 Performance + 6 Efficiency), 24 GB, macOS (Darwin 27.2).
- Node v24.11.1 (V8). Browser: the Claude desktop app's browser pane, Chromium 156,
  WebGPU on Apple Metal (`apple / metal-3`).
- **The machine was shared.** Other agents ran CPU-heavy jobs during all CPU measurements:
  load average 25–43 on 12 cores (recorded per row in the raw JSON). CPU numbers below are
  therefore *lower bounds*. Mitigations:
  - single-thread rates are the 90th percentile of ~50 short chunks (closest to an idle
    core); the median under load is given too;
  - one early measurement at lighter load (before the other jobs peaked) is kept as the
    "idle" reference: 1 thread 16.1 M ops/s at 64 bits, 18.6 M at 40 bits, 12.0 M at 96 bits;
    12 threads 88.2 M at 96 bits (scaling ×7.35). The "idle estimate" columns use that
    scaling on the 1-thread rates.
  - The GPU was not shared; GPU compute numbers are clean, but GPU end-to-end solves include
    host work done on the loaded CPU.

"Measured" means timed on this machine. "Extrapolated" means computed from a measured rate
and the expected work `sqrt(π·n/4)`, with `n ≈ 2^bits`.

## Group operations per second (measured)

One "op" = one step of one walk = one affine point addition (batched inversion amortised)
plus coefficient bookkeeping, canonicalisation and DP/cycle checks.

| field bits | L (32-bit limbs) | js, 1 thread | wasm, 1 thread p90 (median) | wasm, 12 threads (loaded) | WebGPU |
|---|---|---|---|---|---|
| 40 | 2 | 3.3 M | 13.5 M (7.7 M) | – | – |
| 48 | 2 | – | 13.8 M (8.9 M) | 52.6 M | 514 M |
| 56 | 2 | – | 14.3 M (11.6 M) | – | – |
| 64 | 2 | 2.2 M | 13.1 M (7.9 M) | 46.7 M | 570 M |
| 72 | 3 | – | 9.7 M (6.1 M) | – | – |
| 80 | 3 | – | 9.9 M (7.3 M) | 34.7 M | 266 M* |
| 96 | 3 | 1.1 M | 8.5 M (5.6 M) | 30.8 M | 248 M* |
| 100 | 4 | – | 6.6 M (4.5 M) | – | – |
| 128 | 4 | 0.87 M | 6.0 M (3.6 M) | 24.6 M | 122 M* |
| 160 | 5 | – | 4.5 M | – | 95 M* |
| 192 | 6 | – | 3.3 M | – | 53 M* |
| 256 | 8 | 0.50 M | 1.4 M | – | not supported |

Idle reference (early run): wasm 1 thread 18.6 M (40 bits), 16.1 M (64), 10.9 M (66),
11.7 M (96), 9.0 M (128), 5.7 M (160), 3.3 M (256); 12 threads 88.2 M at 96 bits.

Thread scaling under load (wasm, 64 bits): 1 → 6.3 M, 2 → 13.9 M, 4 → 20.8 M, 6 → 30.4 M,
8 → 36.8 M, 12 → 46.7 M. Walks per thread barely matter above 256 (64: 11.2 M, 256: 12.3 M,
1024: 12.8 M, 4096: 12.8 M).

WebGPU: 16384 threads × 16 walks, workgroup 64. `*` = measured with 16–64 steps per dispatch,
which is partly dispatch-overhead bound (at 64 bits, 32 steps gave 237 M and 128 steps 570 M);
the end-to-end solves below show ~335 M at 70 bits (L = 3), so the L ≥ 3 numbers are
underestimates. Thread/walk tuning at 64 bits: 4096×16 → 126 M, 16384×16 → 237 M (32 steps) /
570 M (128 steps), 32768×16 → 540 M, 65536×8 → 240 M (16 steps), 8192×64 → 215 M (16 steps).

Browser vs Node: the wasm engine is the same V8 code path; the browser pane's numbers were too
disturbed by the CPU load to compare cleanly (peaks of ~10 M ops/s at 64 bits seen in the pane).

## Solve times (measured, wall clock, fresh random instances, every k verified)

Node, wasm workers. `ops/expected` near 1 means the run matched theory; small instances pay
fixed overheads (worker start, DP latency with dpBits ≈ 0–7).

| engine | bits | runs | mean | min | max | mean ops / expected | load avg |
|---|---|---|---|---|---|---|---|
| wasm 1 thread | 32 | 20 | 0.085 s | 0.064 | 0.129 | 1.78 | 29.6 |
| wasm 1 thread | 36 | 20 | 0.14 s | 0.072 | 0.223 | 2.44 | 29.6 |
| wasm 1 thread | 40 | 20 | 0.25 s | 0.11 | 0.64 | 1.69 | 28.2 |
| wasm 1 thread | 44 | 20 | 0.65 s | 0.27 | 1.19 | 1.31 | 27.2 |
| wasm 1 thread | 48 | 8 | 2.1 s | 0.62 | 3.6 | 1.15 | 30.9 |
| wasm 1 thread | 50 | 8 | 2.6 s | 0.66 | 5.5 | 0.83 | 30.2 |
| wasm 1 thread | 52 | 5 | 7.7 s | 5.2 | 9.9 | 1.24 | 27.2 |
| wasm 1 thread | 54 | 5 | 11.4 s | 5.4 | 21.3 | 0.94 | 25.4 |
| wasm 12 threads | 48 | 8 | 0.80 s | 0.58 | 1.06 | 2.03 | 26.1 |
| wasm 12 threads | 52 | 8 | 1.39 s | 1.00 | 1.90 | 1.37 | 29.5 |
| wasm 12 threads | 56 | 8 | 4.5 s | 2.0 | 7.6 | 1.03 | 32.5 |
| wasm 12 threads | 60 | 4 | 12.7 s | 10.1 | 14.4 | 0.76 | 39.8 |
| wasm 12 threads | 62 | 4 | 16.9 s | 3.6 | 34.4 | 0.62 | 43.2 |
| wasm 12 threads | 64 | 3 | 92.4 s | 79.0 | 116.0 | 1.35 | 39.1 |

(A 66-bit all-core series was started but stopped: the load average had reached 66.)

Browser, WebGPU engine (131 072 walks = 8192 threads × 16), includes ~1.5 s setup:

| bits | dpBits | time | ops | ops / expected |
|---|---|---|---|---|
| 60 | 14 | 9.8 s | 2.4e9 | 2.88 |
| 64 | 14 | 12.8 s | 5.8e9 | 1.82 |
| 64 | 14 | 13.3 s | 6.2e9 | 1.94 |
| 64 | 14 | 11.6 s | 3.6e9 | 1.13 |
| 66 | 14 | 18.8 s | 5.9e9 | 1.00 |
| 68 | 15 | 24.3 s | 5.3e9 | 0.45 |
| 70 | 15 | 94.2 s | 3.2e10 | 1.46 |
| 56 | 6 | 64.5 s | 4.5e8 | 2.11 (dpBits too low: host-bound, see below) |

With few samples per size these means are noisy: rho's running time is roughly Rayleigh
distributed (median ≈ 0.94×mean, 90th percentile ≈ 1.71×, 99th ≈ 2.42×).

## Extrapolated solve times (mean), 40–100 bits

`node tools/extrapolate.js`. Expected ops `W = sqrt(π·2^bits/4)`; time = W / rate, rate from the
measurement with the same limb count. Columns: 1 core = wasm p90 rate under load; 12 threads
(loaded) = measured all-thread rate under load 26–35; 12 threads (idle estimate) = 1-core rate
× 7.35; WebGPU = 1.5 s setup + (W + 2.1·10⁹ DP-lag ops) / GPU rate (570 M at L = 2 from the dispatch
benchmark; 335 M at L = 3 from the 70-bit solve; 122 M at L ≥ 4, a lower bound). This model
reproduces the measured GPU solves (64 bits: model 11.9 s, measured 11.6–13.3 s; 70 bits:
model 99 s, measured 94 s).
DP table: default dpBits for 12×512 CPU walks (≈16 DPs per walk); RAM ≈ 60 + 12·L bytes per DP
(measured 71/83/96 B at L = 2/3/4), JSON ≈ 3·hexdigits + 5 bytes per DP (measured 53/77/101 B).

| bits | expected ops | 1 core | 12 threads (loaded, measured rate) | 12 threads (idle estimate) | WebGPU | DPs (CPU, 12×512 walks) | DP table RAM | DP JSON |
|---|---|---|---|---|---|---|---|---|
| 40 | 9.29e+5 | 69 ms | 18 ms | 9 ms | 5.3 s | 1.2e+5 (d=3) | 9.8 MB | 4.1 MB |
| 42 | 1.86e+6 | 137 ms | 35 ms | 19 ms | 5.3 s | 1.2e+5 (d=4) | 9.8 MB | 4.4 MB |
| 44 | 3.72e+6 | 275 ms | 71 ms | 37 ms | 5.3 s | 1.2e+5 (d=5) | 9.8 MB | 4.4 MB |
| 46 | 7.43e+6 | 539 ms | 141 ms | 73 ms | 5.3 s | 1.2e+5 (d=6) | 9.8 MB | 4.8 MB |
| 48 | 1.49e+7 | 1.1 s | 283 ms | 147 ms | 5.3 s | 1.2e+5 (d=7) | 9.8 MB | 4.8 MB |
| 50 | 2.97e+7 | 2.2 s | 565 ms | 293 ms | 5.3 s | 1.2e+5 (d=8) | 9.8 MB | 5.1 MB |
| 52 | 5.95e+7 | 4.3 s | 1.1 s | 586 ms | 5.4 s | 1.2e+5 (d=9) | 9.8 MB | 5.1 MB |
| 54 | 1.19e+8 | 8.3 s | 2.3 s | 1.1 s | 5.5 s | 1.2e+5 (d=10) | 9.8 MB | 5.5 MB |
| 56 | 2.38e+8 | 16.6 s | 4.5 s | 2.3 s | 5.7 s | 1.2e+5 (d=11) | 9.8 MB | 5.5 MB |
| 58 | 4.76e+8 | 33.2 s | 10.2 s | 4.5 s | 6.1 s | 1.2e+5 (d=12) | 9.8 MB | 5.8 MB |
| 60 | 9.52e+8 | 66.4 s | 20.4 s | 9.0 s | 6.9 s | 1.2e+5 (d=13) | 9.8 MB | 5.8 MB |
| 62 | 1.90e+9 | 2.4 min | 40.8 s | 19.8 s | 8.6 s | 1.2e+5 (d=14) | 9.8 MB | 6.2 MB |
| 64 | 3.81e+9 | 4.9 min | 81.5 s | 39.6 s | 11.9 s | 1.2e+5 (d=15) | 9.8 MB | 6.2 MB |
| 66 | 7.61e+9 | 13.0 min | 3.7 min | 106.4 s | 30.7 s | 1.2e+5 (d=16) | 11.2 MB | 6.5 MB |
| 68 | 1.52e+10 | 26.1 min | 7.3 min | 3.5 min | 53.4 s | 1.2e+5 (d=17) | 11.2 MB | 6.5 MB |
| 70 | 3.05e+10 | 52.1 min | 14.6 min | 7.1 min | 98.9 s | 1.2e+5 (d=18) | 11.2 MB | 6.9 MB |
| 72 | 6.09e+10 | 104.3 min | 29.2 min | 14.2 min | 3.2 min | 1.2e+5 (d=19) | 11.2 MB | 6.9 MB |
| 74 | 1.22e+11 | 3.5 h | 58.5 min | 28.4 min | 6.2 min | 1.2e+5 (d=20) | 11.2 MB | 7.2 MB |
| 76 | 2.44e+11 | 7.0 h | 116.9 min | 56.7 min | 12.3 min | 1.2e+5 (d=21) | 11.2 MB | 7.2 MB |
| 78 | 4.87e+11 | 13.7 h | 3.9 h | 112.0 min | 24.4 min | 1.2e+5 (d=22) | 11.2 MB | 7.6 MB |
| 80 | 9.74e+11 | 27.4 h | 7.8 h | 3.7 h | 48.7 min | 1.2e+5 (d=23) | 11.2 MB | 7.6 MB |
| 82 | 1.95e+12 | 2.3 d | 15.6 h | 7.5 h | 97.2 min | 1.2e+5 (d=24) | 11.2 MB | 7.9 MB |
| 84 | 3.90e+12 | 4.6 d | 31.2 h | 14.9 h | 3.2 h | 1.2e+5 (d=25) | 11.2 MB | 7.9 MB |
| 86 | 7.80e+12 | 9.9 d | 2.6 d | 32.5 h | 6.5 h | 1.2e+5 (d=26) | 11.2 MB | 8.2 MB |
| 88 | 1.56e+13 | 19.9 d | 5.2 d | 2.7 d | 12.9 h | 1.2e+5 (d=27) | 11.2 MB | 8.2 MB |
| 90 | 3.12e+13 | 39.8 d | 11.7 d | 5.4 d | 25.9 h | 1.2e+5 (d=28) | 11.2 MB | 8.6 MB |
| 92 | 6.24e+13 | 79.5 d | 23.4 d | 10.8 d | 2.2 d | 1.2e+5 (d=29) | 11.2 MB | 8.6 MB |
| 94 | 1.25e+14 | 170.7 d | 46.9 d | 23.2 d | 4.3 d | 1.2e+5 (d=30) | 11.2 MB | 8.9 MB |
| 96 | 2.49e+14 | 341.4 d | 93.7 d | 46.5 d | 8.6 d | 1.2e+5 (d=31) | 11.2 MB | 8.9 MB |
| 98 | 4.99e+14 | 2 y | 234.7 d | 119.2 d | 47.4 d | 1.2e+5 (d=32) | 12.5 MB | 9.3 MB |
| 100 | 9.98e+14 | 5 y | 469.4 d | 238.4 d | 94.8 d | 1.2e+5 (d=33) | 12.5 MB | 9.3 MB |

GPU walks need dpBits ≥ 14 (see below), so a GPU DP table is about W / 16384 entries:
~230 k at 64 bits, 7.4 M at 80 bits (~600 MB in memory: too much for a tab), which is a second
reason the GPU path needs fewer walks or larger dpBits above ~76 bits.

## Recommendation

Assuming the curve for "b bits" has n close to 2^b (if the table's primes sit lower in the
range, times shrink by up to √2):

- **START_BITS = 54.** One core: measured mean 11.4 s (5 runs, loaded machine), extrapolated
  8.3 s at the loaded p90 rate and ~6.5 s on an idle M6 core. An older laptop core
  (roughly half an M6 core) lands at ~13–16 s. 55 bits would be ~9–12 s on this machine
  if the table allows odd sizes and the target should err long.
- **~1 minute on all cores: 64 bits** (idle estimate 40 s; 82 s with the loaded rate;
  measured 92 s mean over 3 runs at load average 39). Call it 63–64 bits.
- **~1 hour on all cores: 76 bits** (idle estimate 57 min; 74 bits under the loaded rate).
- WebGPU on this machine: ~10 s at 62–64 bits (measured 11.6–13.3 s at 64), ~1 min at
  68 bits, ~1 hour at ~80 bits (extrapolated; 70 bits measured 94 s). A GPU is worth about 30–40 CPU cores' worth
  of ops here, but fixed costs (setup, DP lag) make it useless below ~60 bits.

Every +2 bits doubles the expected time, consistent with the plan's difficulty unit.

## WebGPU: feasibility and design (implemented as a working prototype)

Status: works in Chromium/WebGPU on Apple Metal; bit-identical to the CPU engines; solved
60–70-bit instances in the browser; limited to p ≤ 192 bits.

- **Limb layout.** WGSL has 32-bit integers only, and no 32×32→64 multiply-high. The field is
  stored as 2L limbs of 16 bits, each in a `u32`; a 16×16 product plus two 16-bit carries fits
  in 32 bits, so CIOS Montgomery multiplication needs no emulated wide multiply. With 2L
  16-bit limbs the Montgomery radix is 2^(32L), *the same numbers* as the CPU engines'
  L × 32-bit limbs, so walk states and DPs are interchangeable between CPU and GPU.
  Storage buffers hold packed 32-bit words; limbs are unpacked in registers.
- **Batched affine additions.** Each GPU thread owns M walks (16 in the benchmarks). Per step
  it forms the M differences `x(R_j) − x(W)`, multiplies them up (prefix products), does one
  Fermat inversion, and walks back (Montgomery's simultaneous inversion), then completes each
  affine addition: ~6 multiplications per walk plus 1/M of an inversion. Walk state is
  laid out struct-of-arrays in a storage buffer (word f of walk w at f·NW + w) so neighbouring
  threads touch neighbouring words. The 2048-entry jump table is a read-only storage buffer.
- **Distinguished points.** A thread that hits a DP converts x out of Montgomery form,
  `atomicAdd`s a counter and writes (walk index, x, A, B) to an output buffer sized from the
  expected DP count. The host reads the counter, then only the used part of the buffer.
  Restart requests use the same buffer with a flag bit; the host re-seeds those walks
  (computed by a wasm helper) between dispatches. Overflow falls back to scanning walk status.
- **Fruitless cycles.** 2- and 4-cycle detection and the deterministic escape (double the
  smallest point of the cycle) run in-shader, so GPU walks merge with CPU walks.
- **What did not work / limits found:**
  - The Metal shader compiler crashed (XPC_ERROR_CONNECTION_INTERRUPTED) when the inversion's
    exponent loop had a constant trip count (it unrolls everything). Taking the bound from a
    uniform fixed it.
  - At L = 8 (256-bit fields) the escape path diverges from the CPU engines even though the
    field arithmetic alone tests exact on 4096 random inputs; most likely a Metal
    miscompile/resource limit in the deep call chain. The engine refuses L > 6; browser locks
    are far below that.
  - DP throughput is a host bottleneck: at 5·10⁸ ops/s the GPU must use dpBits ≥ 14
    (≤ ~30 k DPs/s). At dpBits 6 a 56-bit solve took 64 s. With 131 k walks this adds
    ~2·10⁹ ops of collision-detection lag.
  - Start points: two scalar multiplications per walk took 2.4 s for 131 k walks; walks are now
    started on an arithmetic progression `W_0 + i·J` (one addition each).
- **Done in C1:** fallback to wasm when WebGPU is missing, refuses the field size or fails; a GPU-vs-wasm
  cross-check on each lock before use; hybrid mode tested. **Still open:** run the GPU lane in a worker, overlap dispatch and readback
  (double-buffer), larger steps per dispatch, test on non-Apple GPUs (Windows D3D12, Android),
  fall back to wasm when `navigator.gpu` is missing.

## Reproduce

```
cd miner
npm test                         # correctness (≈20 s)
node bench/bench.js rates        # ops/sec table
node bench/bench.js solve        # solve-time series
node tools/extrapolate.js        # extrapolated table from results-node.json + results-browser.json
node bench/search.js             # curve-search overhead per level -> bench/results-search.json
npm run demo                     # demo page: end-to-end jobs in the browser (WebGPU with ?gpuMinBits=56)
node tools/serve.js              # then open http://localhost:8787/bench/browser.html (WebGPU)
```
