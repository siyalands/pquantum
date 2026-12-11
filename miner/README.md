# miner/ — lock miner library

Mines the locks of `docs/SPEC.md` in the browser. For `(chainId, collection, miner, level, serial)`:

1. **Derive** (SPEC 5): `root = H(TAG_ROOT, chainId, collection, miner, level, serial, counter)`,
   curve `y² = x³ − 3x + b` over `F_p` (`p = p_level` from the prime table), `G`, `P` by hash-to-curve.
2. **Find a prime-order curve** (SPEC 6, 18.2): counters `0, 1, 2, …`; skip degenerate `b` and curves with a
   2-torsion point; count the rest by baby-step giant-step over the Hasse interval (wasm, batched); keep the
   first counter whose order `n` passes every contract check (contract Miller–Rabin with hash-derived bases,
   `n ≠ p`, Hasse, embedding degree > 32, `n·G = O`) **and** an independent strong primality test.
3. **Solve** `k·G = P` with parallel Pollard rho (unchanged engines: JS BigInt, Rust→WASM, WebGPU).
4. **Re-verify** with the BigInt mirror of the contract (`verifyLock`) and return `commit` (SPEC 7) and the
   exact `mint(level, serial, counter, n, k)` calldata (SPEC 8.1, selector `0x20895295`).

Everything in steps 1–2 and 4 is checked against `sim/results/lock_vectors.json` (SPEC 19.1): all 9 accepted,
9 order-only and 20 rejected vectors, plus the curve search reproduces every vector's `counter` and `n` up to
80 bits. See `BENCHMARK.md` for speeds; `SPEC_ISSUES.txt` for points where SPEC was read conservatively.

No npm dependencies. Node ≥ 20 for tests and benches. `npm test` (~10–15 s, 48 tests).

## API for the site

```js
import { MinerClient, IndexedDbStorage, chooseLevel, solutionStatus, nextSerial } from 'pq-miner';

const client = new MinerClient({ storage: new IndexedDbStorage('pq-miner') });   // engine: 'auto'
client.on('progress', (e) => render(e));            // search or solve progress, ~2/s
client.on('solved', ({ solution }) => offerMint(solution));
client.on('job', ({ job }) => updateRow(job));      // status changes
client.on('engine', (e) => console.log(e.engine, e.reason));
client.on('error', ({ jobId, error }) => showError(jobId, error));
await client.init();                                 // restores jobs + solutions; resumes jobs that were running

const job = await client.addJob({ chainId: 1, collection, miner: account, level: 58, serial: 0n });
await client.pause(job.id); await client.resume(job.id); await client.remove(job.id);
client.listJobs(); client.listSolutions({ includeSubmitted: false });
await client.markSubmitted(solution.id, { txHash });   // keeps the record, flags it
```

### MinerClient options

| option | default | meaning |
|---|---|---|
| `storage` | IndexedDB in browsers, memory in Node | any `MinerStorage` (below) |
| `engine` | `'auto'` | `'auto'`, `'wasm'`, `'js'`, `'webgpu'`, `'hybrid'` (GPU + wasm workers) |
| `threads` | `navigator.hardwareConcurrency` | wasm workers for solving |
| `searchThreads` | `min(threads, 4)` | workers for the curve search |
| `checkpointMs` | 15000 | how often a running job is saved |
| `concurrency` | 1 | jobs running at once; the others wait in the queue (FIFO by creation) |
| `autoStart` | true | start queued jobs automatically (else call `client.start()`) |
| `gpu` | `{ minBits: 62, walks: 65536, M: 16, crossCheck: true }` | when `auto` uses the GPU |
| `maxBabyLog2` | 21 | BSGS table size (2²¹ entries = 32 MB per search worker) |
| `wasmModule` | `new URL('../wasm/pq_rho.wasm', import.meta.url)` | Module, bytes or URL of the wasm |

### Methods

| method | |
|---|---|
| `init()` | load storage; jobs that were `searching`/`solving` become `queued` and resume. Call once (idempotent). |
| `addJob(params, {start = true})` | queue a lock; returns the job. The same params return the existing job. Throws on a bad level/address/serial. |
| `pause(id)` / `resume(id)` | a running job is checkpointed before it stops; a paused job stays paused across reloads |
| `remove(id)` | stops it and deletes its saved progress; its solution (if any) is kept |
| `getJob`, `listJobs()` | plain copies of job records (below) |
| `listSolutions({includeSubmitted})`, `getSolution`, `markSubmitted(id, {txHash})`, `removeSolution(id)` | finished solutions |
| `takenSerials({chainId, collection, miner})` | serials used by local jobs/solutions (combine with `nextSerial`) |
| `close()` | checkpoint running jobs (they resume on the next `init`) and stop |
| `kill()` | terminate without saving (what a crashed tab does; used by the tests) |

Job ids are `${chainId}:${collection}:${miner}:${level}:${serial}` (lower-case addresses).

### Events

- `progress` with `phase: 'search'`: `{ jobId, counter, tried, counted, ops, expectedTried, rate (counters/s), etaSeconds, elapsedMs }`;
  a final one with `done: true, counter` when the curve is found.
- `progress` with `phase: 'solve'`: `{ jobId, ops, expected, fraction, rate (ops/s = the hashrate), etaSeconds,
  etaP90Seconds, elapsedMs, dps, dpBits, walks, engine }`. **Rho has no guaranteed finish.** `etaSeconds` is the
  expected remaining time *given that it has not finished yet* (Rayleigh model, `remainingWork`): it shrinks but
  never reaches 0, and `fraction` can pass 1. Show "expected time remaining", never a bar to 100 % (SPEC 18.5).
- `solved`: `{ jobId, solution }`. `job`: `{ job }` on every status change. `engine`: `{ jobId, engine, reason, fallback? }`.
  `error`: `{ jobId, error }` (the job goes to `status: 'error'`; `resume(id)` retries).

### Records

Job: `{ id, params: {chainId, collection, miner, level, serial}, status: 'queued'|'searching'|'solving'|'paused'|'solved'|'error',
error, search: {next, tried, counted, ops, ms}, lock: null | {counter, n, root, p, a, b, gx, gy, px, py}, rho: null |
{dpBits, ops, elapsedMs, walks, dpCount, chunks}, solutionId, createdAt, updatedAt }`. Numbers that can exceed 2⁵³ are
`0x` hex or decimal strings.

Solution (`id` = lock root): `{ chainId, collection, miner, level, serial, counter, n, k, root, commit, to, calldata, ops,
elapsedMs, createdAt, submitted, txHash }`. To mint: `eth_call` then `eth_sendTransaction({ from: miner, to, data: calldata,
value: mintPrice() })` from **the same `miner` account** (the lock is bound to `msg.sender`). On `OneMintPerBlock`,
`LevelTooLow` or `WrongPayment` keep the solution and retry later: **solutions never expire** (SPEC 8.2). Solutions are only
deleted by `removeSolution`.

### Level policy (SPEC 9, 10, 18.5)

Pure functions; read the chain values and pass numbers in.

```js
import { currentLevel, requiredBits, chooseLevel, solutionStatus, acceptedAt, nextSerial, tokensLeftInEpoch,
         estimateSolveSeconds, epochOf } from 'pq-miner';
const state = { storedLevel, lastMintTime, startBits };          // Collection.levelState(), START_BITS()
const e = epochOf(totalMinted + 1);
const req = requiredBits(state, e, nowSeconds);                  // = Collection.requiredBits()
const { level } = chooseLevel({ requiredBits: req, epoch: e, startBits,
  expectedSeconds: (b) => estimateSolveSeconds(b, measuredOpsPerSecond),
  epochEndsInSeconds: tokensLeftInEpoch(totalMinted) * 60 });    // optional; the site's own estimate
const serial = await nextSerial((s) => collection.serialUsed(miner, s), client.takenSerials({ chainId, collection, miner }));
solutionStatus(solution, { currentLevelUnits, serialUsed });     // 'ready' | 'wait-level' | 'used'
acceptedAt(solution.level, state, e, now);                       // when a held solution becomes valid if nobody mints
```

Rules implemented: aim at `requiredBits` with margin 0; if the level sits on the epoch floor and 1.7× the expected time is
after the estimated epoch end, aim at the next epoch's floor; never abandon a running job when the level rises (the job API
never cancels anything by itself); hold finished solutions (a solution of level `b` is accepted whenever `240·b ≥ currentLevel`,
including a higher level than required); a fresh, lowest unused serial per lock.

### Lower-level functions

```js
import { deriveLock, verifyLock, findCounter, evalCounter, WasmOrder, encodeMint, decodeMint, commitOf, seedFrom } from 'pq-miner';
const lock = deriveLock({ chainId, collection, miner, level, serial, counter });   // {p, a, b, root, gx, gy, px, py, ...}
const { counter, n } = await findCounter({ chainId, collection, miner, level, serial });   // one thread
const { error, commit } = verifyLock({ ...params, counter }, n, k);                 // mirror of the contract check
const data = encodeMint({ level, serial, counter, n, k });                          // 0x20895295…, 164 bytes
```

`src/index.d.ts` has the types of the whole public surface.

### Storage

```ts
interface MinerStorage {
  get(store, key); put(store, key, value); delete(store, key);
  list(store, prefix?): Promise<[key, value][]>;   // ascending keys
  deletePrefix(store, prefix);
}
```

`IndexedDbStorage(name)` (one database, object stores `jobs`, `dps`, `solutions`) and `MemoryStorage(map?)` (Node tests; pass the
same `Map` to a second instance to simulate a reload). Values are plain data; BigInts are stored as hex strings.

Persistence model: the job record holds the search cursor (`search.next` = lowest counter not yet ruled out), the found curve,
and the rho walk states; distinguished points go to `dps` in **append-only chunks** keyed `${root}:${seq}`, written before the
job record that counts them, so a tab killed at any moment leaves a consistent state (an orphan chunk is ignored). Losing the
walks costs only `walks · 2^dpBits` operations; the DP table carries the progress. DP chunks are deleted when the job is
solved. A GPU job at dpBits 14 stores ~60 bytes per 16 k operations (≈ 0.5 M DPs, ~30 MB at 8·10⁹ ops); checkpoints are
made on the page's thread, so keep `checkpointMs` ≥ 15 s for GPU jobs.

## Engines and the `auto` choice

| engine | where | status |
|---|---|---|
| `js` | `src/engines/js-engine.js` | BigInt reference, ~5× slower than wasm. Cross-checks and fallback without WebAssembly. |
| `wasm` | `src/engines/wasm-engine.js` + `wasm/pq_rho.wasm` (`rust/`) | Main CPU engine, one instance per worker. |
| `webgpu` | `src/engines/webgpu-engine.js` | Fields up to 192 bits (L ≤ 6), runs on the page's thread. |
| `hybrid` | one WebGPU lane + `threads − 1` wasm workers | tested in Node with a stand-in GPU lane and in Chromium/Metal on a real GPU (62- and 70-bit locks). |

`auto` resolves per lock: WebAssembly missing → `js`. WebGPU present and the level ≥ `gpu.minBits` (62: below that the GPU's
setup and DP lag cost more than it gains, see BENCHMARK.md) and the field ≤ 192 bits → run the **cross-check** on this lock
(GPU and wasm walk the same 1024 walks 96 steps with dpBits 3; DP sets and all walk states must be identical) → `hybrid` if it
passes, else `wasm` with the reason in the `engine` event. Any later GPU failure (device lost, shader error) falls back to wasm
workers inside the miner (`engine` event with `fallback: true`). `WebGpuEngine.create` refuses L > 6 (the Metal miscompile at
256 bits) **before** touching the GPU, with an `UnsupportedError`; `WebGpuEngine.unsupported(spec)` tells you why up front.

**Cross-check rule.** Every engine's output is untrusted: each collision is turned into `k` and checked `k·G = P` with BigInt
(`Collector`), a wrong DP can cost time but never yields a wrong answer; the GPU is cross-checked against wasm before it is used
on a lock; the curve search re-checks the order with BigInt (`orderProblem`) before solving; and the final solution goes through
`verifyLock` (the full contract mirror) before it is stored or emitted.

The order engine (`WasmOrder`, `rust/src/order.rs`) supports `p < 2^128`; BSGS is practical to ~96 bits (BENCHMARK.md). SPEC 23
notes that above ~100 bits a kangaroo/SEA counter is needed; those levels are not mineable in a browser anyway.

## Using it from Vite + React

The package is plain ESM (`"type": "module"`, `exports["."]` → `src/index.js`, types `src/index.d.ts`).

- Workers are created with `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` and the wasm is fetched
  from `new URL('../../wasm/pq_rho.wasm', import.meta.url)`. Vite handles both patterns at build and dev time.
- Add the package to `optimizeDeps.exclude` (`optimizeDeps: { exclude: ['pq-miner'] }`); esbuild's pre-bundling would
  otherwise move the files and break the `import.meta.url` paths. Set `worker: { format: 'es' }`.
- Node-only modules (`node:worker_threads`, `node:fs`) are imported through a variable specifier (`src/env.js`), so the browser
  bundle never resolves them.
- No `SharedArrayBuffer`, so no COOP/COEP headers are needed.
- To serve the wasm from elsewhere, pass `wasmModule` (a URL or a compiled `WebAssembly.Module`).

React sketch:

```jsx
const client = useMemo(() => new MinerClient({ storage: new IndexedDbStorage('pq-miner') }), []);
useEffect(() => { client.init(); const off = client.on('progress', setProgress); return () => { off(); client.close(); }; }, [client]);
```

Demo: `npm run demo` then open `http://localhost:8787/demo/index.html` (`?gpuMinBits=56` to use the GPU at lower levels).
It mines locks of the vector collection end to end, shows search and solve progress, ETA and hashrate, survives reloads, and
lists solutions with their calldata.

## Layout

```
src/
  index.js / index.d.ts  public API and its types
  jobs.js            MinerClient: queue, search pool, solve, checkpoints, events, engine choice
  lock.js            SPEC 4-7, 13: tags, prime table, derivation, order checks, verifyLock, commit, seeds
  order.js           2-torsion sieve, BSGS (js reference + WasmOrder), evalCounter, findCounter
  calldata.js        mint calldata encode/decode (SPEC 8.1)
  policy.js          controller (SPEC 9), epochs (SPEC 10), level policy (SPEC 18.5), ETA model
  storage.js         MemoryStorage, IndexedDbStorage
  primes.js          GENERATED from curves/table.json by tools/gen-primes.js (SPEC 4.3)
  env.js             environment detection, bundler-safe Node imports
  bigint.js keccak.js curve.js spec.js collector.js miner.js worker.js engines/   (rho core)
rust/src/lib.rs      wasm rho engine; rust/src/order.rs: batched BSGS point counting
wasm/pq_rho.wasm     built module (node tools/build-wasm.js)
test/                node --test suites (lock vectors, order, calldata/policy, jobs, engines, solve, reference)
bench/               bench.js (rho rates/solves), search.js (curve-search overhead), browser.html/js (WebGPU)
demo/                index.html + demo.js
```

## Tests

`npm test`:

- `lock.test.js`: tags; prime table vs `curves/table.json`, SHA-256 of `primes.bin` and `PRIMES_CODEHASH`; MR bases example;
  every accepted vector (root, b, G, P, increments, order, k, commit, seed, fallback seed); the SPEC 19.1 example in full; every
  order-only vector (and `k = n − 1` → `BadSolution`); all 20 rejected vectors with the expected error; the curve search
  reproduces counter and `n` for every vector up to 80 bits.
- `order.test.js`: BSGS (js, wasm, wasm with tiny tables) and the 2-torsion sieve against brute-force point counts on ~900 tiny
  curves; js/wasm agreement on 40–72-bit curves; per-counter verdicts js = wasm; `findCounter` start/ordering.
- `calldata-policy.test.js`: selector from the signature, layout, round trip, range checks; both controller tables of SPEC 9;
  epochs; level policy; ETA model.
- `jobs.test.js`: end-to-end level-40 job (calldata = vector); kill mid-solve → reload → same `k`, saved DPs reused; kill
  mid-search → reload → same counter; queue order, pause/resume of queued jobs, remove keeps solutions; hybrid mode with a
  stand-in GPU lane (solve, snapshot, resume); GPU refusal/failure → wasm fallback; `auto` → hybrid; large DP chunks.
- `engines.test.js`, `solve.test.js`, `reference.test.js`: the original rho suite (js/wasm bit identity 16–256 bits, solves,
  snapshot/resume, corrupted DPs).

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

## Order counting (rust/src/order.rs)

For `Q = G`: find `t` with `(p+1)·Q = t·Q`, `|t| ≤ 2√p`, then `n = p + 1 − t`. Baby steps `j·Q`, `j = 1..m`
(`m ≈ p^(1/4)`, capped at `2^maxBabyLog2`), stored by the low 32 bits of Montgomery x (equal keys all kept; every hit is
confirmed by recomputing `j·Q`, which also gives the sign of `j`). Giant steps `R ∓ i·S·Q` with `S = 2m + 1`, both directions
from `R = (p+1)·Q`, so the expected scan is `|t|/S` per direction. Baby and giant steps are affine additions batched over 256
lanes (Montgomery's simultaneous inversion). A baby step that hits infinity proves `ord(Q) ≤ m`, i.e. a composite order, and
stops early. If the returned `n` is prime, `#E = n` (SPEC 6.1 argument); otherwise the curve is skipped. Results are
independent of the lane count and identical to the BigInt reference for prime orders (tests).

## Known limits

- WebGPU: fields ≤ 192 bits; runs on the page's thread; tested only on Apple Metal. GPU lanes need dpBits ≥ 14, which adds
  ~walks·2¹⁴ ops of collision lag, so `auto` uses the GPU from 62 bits.
- The DP table lives in a JS `Map` (~70–100 B per DP); a few million DPs is the practical ceiling per job.
- Order counting is BSGS: memory `2^maxBabyLog2 · 8` bytes per search worker; at 96 bits a lock's search takes minutes on
  one thread (seconds per worker-minute with 4 search workers), still < 0.01 % of the solve.
- `testdata/curves.json` are throwaway CM test curves used by the engine tests and benches, not project curves.
