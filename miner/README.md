# miner/ — lock-breaking engine

Solves the lock: given a prime-order curve `y² = x³ + ax + b` over F_p with generator
`G` of order `n`, and the miner's lock point `P = lockOf(address)` (try-and-increment
hash-to-curve, identical to `docs/seed/Lock.sol`), find `k` with `k·G = P`.

Algorithm: parallel Pollard rho with distinguished points (van Oorschot–Wiener),
r-adding walk (r = 2048), the negation map (canonical `±W`), and fruitless-cycle
handling. Expected work is about `sqrt(π·n/4)` group operations.

Three engines run the exact same walk, so their distinguished points (DPs) mix in
one table and a saved state can be resumed with any of them:

| engine | where | status |
|---|---|---|
| `js` | `src/engines/js-engine.js` | BigInt reference, ~5× slower than wasm (2–3 M ops/s at ≤ 64 bits). Used for cross-checks and as a fallback. |
| `wasm` | `src/engines/wasm-engine.js` + `wasm/pq_rho.wasm` (from `rust/`) | Main CPU engine, one instance per Web Worker. |
| `webgpu` | `src/engines/webgpu-engine.js` | Working prototype, fields up to 192 bits. Bit-identical to wasm in tests; solved 60–70-bit locks in the browser. |

Every solution is re-checked with the BigInt reference (`verifySolution`: `k·G == P`)
before it is returned. A wrong DP from a fast engine can cost time but can never
produce a wrong answer.

See `BENCHMARK.md` for speeds and the START_BITS recommendation.

## Layout

```
src/
  bigint.js          BigInt helpers (modpow, inverse, Miller-Rabin, limbs)
  keccak.js          keccak256 (Ethereum padding), no dependencies
  curve.js           reference curve math, lockOf(), verifySolution(), validateInstance()
  spec.js            walk spec: limb count, jump-table derivation, DP-bit choice
  collector.js       DP table, collision -> k, reference verification, (de)serialize
  miner.js           orchestrator: workers / GPU lanes, progress, snapshot/resume
  worker.js          Web Worker / worker_threads entry for js + wasm engines
  engines/           js-engine.js, wasm-engine.js, webgpu-engine.js
rust/                wasm engine source (no wasm-bindgen; plain C ABI exports)
wasm/pq_rho.wasm     built module (node tools/build-wasm.js)
test/                node --test suites
bench/               bench.js (Node), browser.html + browser.js (browser/WebGPU)
tools/               build-wasm.js, gen-curves.js (throwaway CM curves), serve.js
testdata/curves.json throwaway prime-order test curves, 12..256 bits (NOT the real table)
```

No npm dependencies. Node ≥ 20 for tests/bench (`npm test`, `npm run bench`).
Rebuild the wasm with `node tools/build-wasm.js` (needs `rustup target add wasm32-unknown-unknown`).

## Using it from a site

### Instance

All engines take an instance object. Values may be BigInt, decimal or `0x` hex strings:

```js
{ p, a, b, gx, gy, n, px, py }
```

From a curve-table row and an address:

```js
import { instanceForAddress, verifySolution } from 'miner/src/curve.js';
const inst = instanceForAddress({ p, a, b, gx, gy, n }, '0xYourAddress'); // P = lockOf(address)
```

`lockOf` requires `p ≡ 3 (mod 4)` and returns exactly what `Lock.sol` computes
(`x = keccak256(abi.encodePacked(addr)) mod p`, increment until `x³+ax+b` is a square,
`y = rhs^((p+1)/4)`, no sign normalisation). The answer `k` satisfies `k·G == (px, py)`
exactly, which is what `Lock.verify` checks.

### Miner

```js
import { Miner } from 'miner/src/miner.js';

const miner = new Miner(inst, {
  engine: 'wasm',                 // 'wasm' | 'js' | 'webgpu' | 'hybrid' (GPU + wasm workers)
  threads: navigator.hardwareConcurrency,
  walksPerThread: 512,
  state: savedStateOrUndefined,   // from snapshot(); resumes the DP table and walks
  onProgress: ({ ops, expected, rate, dps, elapsedMs, dpBits, walks }) => { ... },
  // only for webgpu / hybrid:
  createGpuEngine: (spec, walks) => WebGpuEngine.create(spec, walks, { M: 16 }),
  gpuWalks: 131072,               // 8192 threads x 16 walks; dpBits is floored at 14 for GPU lanes
});

const result = await miner.solve();     // { status: 'solved', k, ops, elapsedMs, stats } or { status: 'stopped' }
miner.stop();                           // resolves solve() with 'stopped' after the current chunk
const state = await miner.snapshot();   // JSON-able; call while running or after stop(), before destroy()
miner.destroy();                        // terminates workers (solve() does this itself when solved)
```

Progress: `ops / expected` is the fraction of the *expected* work done. Rho has no
guaranteed finish; solve time is random (roughly Rayleigh distributed: about 1 in 10
runs takes 1.7× the mean, 1 in 100 takes 2.4×). Show it as "expected time remaining",
never as a hard progress bar to 100 %.

Each engine call is sized to `targetMs` (default 200 ms), so `stop()` and progress are
responsive. Workers are module workers created with
`new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })`, which Vite
bundles as is. The wasm is fetched from `new URL('../../wasm/pq_rho.wasm', import.meta.url)`;
pass `wasmModule` (a compiled `WebAssembly.Module`, bytes or URL) to override.

### Persistence (IndexedDB)

`snapshot()` returns:

```js
{
  format: 'pq-rho-state', version: 1,
  instance: { p, a, b, gx, gy, n, px, py },   // hex
  dpBits,                                      // must be reused on resume (it is, automatically)
  ops, elapsedMs,                              // cumulative counters
  dps:   ['x,a,b', ...],                       // hex, no 0x; the valuable part
  walks: [['0xA', '0xB'], ...],                // current walk positions W = A·G + B·P
}
```

Store it under a key like `${chainId}:${contract}:${address}:${bits}`. Suggested policy:
snapshot every 30–60 s and on `visibilitychange`/`pagehide`. On load, pass it back as
`state`. A resumed miner may use a different engine or thread count; walks are
re-distributed and new random walks are added if needed. The DP table is what carries
the progress; losing the walks costs only about `walks · 2^dpBits` operations.
Size: ~`3 · 2 · bytes(p)` hex chars per DP; see BENCHMARK.md for counts. For large
tables store `dps` in chunks (append-only) instead of rewriting one big record.

A state is bound to one instance (one address on one curve). When the required
difficulty changes, the old state stays valid for its own curve (solutions do not expire
in the plan), so keep states per curve.

### Low level engine interface

All three engines implement:

```js
const e = await Engine.create(spec, opts)  // JsEngine / WasmEngine: (spec, {module, seed})
                                           // WebGpuEngine: (spec, walks, {device, M, wg})
e.addWalks([{ a, b }, ...])                // js/wasm only (GPU takes walks in create)
const dps = e.run(steps)                   // [{x, a, b}] BigInt, x in standard form (GPU: await)
e.exportWalks()                            // [{a, b}] (GPU: await)
e.getStats()                               // { steps, esc2, esc4, restarts, dps, walks }
e.destroy()
```

`spec = makeSpec(instance, { walks, dpBits })` from `src/spec.js` (plain JSON).
`new Collector(instance)` keeps the DP table: `add(dp)` returns a verified `k` or null.

## Walk specification (all engines must match bit for bit)

- `L = ceil(max(bits(p), bits(n)) / 32)` limbs; Montgomery radix `R = 2^(32L)`.
  Points are stored as `(x·R mod p, y·R mod p)` ("Montgomery form"); the rules below
  read those numbers. The GPU uses 2L 16-bit limbs, which gives the same R.
- Jump table, r = 2048: `seed = keccak256("PQ-RHO-V1" ‖ p‖a‖b‖gx‖gy‖n‖px‖py)` (each 32-byte
  big-endian); `c_j = keccak256(seed ‖ be32(j) ‖ 0x00) mod n`, `d_j = keccak256(seed ‖ be32(j) ‖ 0x01) mod n`;
  `R_j = c_j·G + d_j·P` (if that is infinity, use `d_j + 1`, repeat).
- `lo = (Montgomery x) mod 2^64`. Index `j = lo mod 2048`. DP iff bits
  `[11, 11+dpBits)` of `lo` are all zero.
- Canonical form: if Montgomery `y ≥ (p+1)/2`, replace `y → p−y`, `A → −A`, `B → −B`.
  Every stored walk point is canonical, so `W` and `−W` are one state (negation map).
- Step: `j` = forced index if set (and clear it), else `lo mod 2048`;
  `W' = canon(W + R_j)`, `A' = A + c_j`, `B' = B + d_j` (mod n).
  If `x(W) == x(R_j)` the walk restarts from a random start.
- Fruitless cycles: each walk keeps `lo` of its last three points `h1, h2, h3`
  (sentinel `2^64−1`). If `lo(W') == h1` it is a 2-cycle, else if `lo(W') == h3` a
  4-cycle. Escape: walk the cycle from `W'` with unforced steps, take the point with
  the smallest Montgomery x, and set `W = canon(2·that)` (coefficients doubled), history
  reset. The escape depends only on the cycle, so walks that merged stay merged.
  Otherwise shift history `h3=h2, h2=h1, h1=lo(W)`.
- After each step `len += 1`. If `W` is a DP: emit `(x standard, A, B)`, set the forced
  index for the next step to `A mod 2048` (so walks that merged and share a DP split
  apart instead of duplicating work), `len = 0`. Else if `len > 2^max(6, dpBits+4)`,
  restart (long cycles, probability e^-16 for a legal walk).
- Collision: two DPs with the same x are the same canonical point:
  `A1 + B1·k ≡ A2 + B2·k (mod n)` gives `k = (A1 − A2)/(B2 − B1)`, then verified.

`test/engines.test.js` checks js and wasm agree on every DP and walk state for 16..256-bit
fields; `bench/browser.html` → "GPU vs WASM bit-identity check" does the same for WebGPU.

## Tests

`npm test` (≈20 s):

- keccak vectors; all test curves validate (n prime, n·G = O, n > 4√p ⇒ #E = n);
  brute-force point count on 12/14-bit curves; Jacobian vs repeated affine addition.
- js and wasm walks bit-identical (DPs, walk states, cycle-escape counts) at 16..256 bits.
- 12..18-bit instances solved by js and wasm rho and compared with brute-force logs;
  edge targets k = 1, 2, 3, n−1, n−2, n/2.
- `Miner` with wasm workers solves 24..44-bit instances and returns the known k;
  js workers; stop → snapshot → JSON → resume with a different thread count;
  corrupted DPs are rejected by the collector.

## Known limits

- `hybrid` (GPU + wasm workers in one Miner) is implemented but has not been benchmarked.
- GPU lanes need dpBits ≥ 14: below that the GPU emits hundreds of thousands of DPs per
  second and the page cannot keep up (measured: a 56-bit solve took 64 s at dpBits 6).
  With 131k GPU walks that adds ~2·10⁹ ops of collision-detection lag (~5 s), so the GPU
  only pays off above ~64 bits. Fresh GPU walks start on an arithmetic progression
  `W_0 + i·J` (one addition each) to keep setup around a second.
- WebGPU prototype: fields ≤ 192 bits (at 256 bits the cycle-escape path diverges on
  Apple Metal; plain field arithmetic tests exact). No restart on GPU: walks needing a
  restart are frozen and re-seeded from the CPU after each dispatch. Not yet wired into a
  worker; runs on the page's thread (dispatches are async, so the UI stays responsive).
- The DP table lives in a JS `Map`; at ~150 bytes per DP the practical ceiling is a few
  million DPs. dpBits is chosen so the table holds about 16 DPs per walk.
- `testdata/curves.json` are CM curves (class number 1, discriminants −7…−163) made only
  for testing. Their speed is representative, but they are not the project's curves.
