// High-level job API: end-to-end mining, persistence and resume after a hard kill,
// queueing, pause/resume, engine fallback and the hybrid (GPU + CPU) lane mix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MinerClient } from '../src/jobs.js';
import { MemoryStorage } from '../src/storage.js';
import { decodeMint } from '../src/calldata.js';
import { Miner } from '../src/miner.js';
import { makeSpec } from '../src/spec.js';
import { WasmEngine } from '../src/engines/wasm-engine.js';
import { WebGpuEngine, UnsupportedError } from '../src/engines/webgpu-engine.js';
import { Curve, normalizeInstance } from '../src/curve.js';
import { randBelow } from '../src/bigint.js';
import { curve } from './helpers.js';

const V = JSON.parse(readFileSync(new URL('../../sim/results/lock_vectors.json', import.meta.url)));
const vec = (level, serial = 0, miner = V.accepted[0].miner) => V.accepted.find((v) => v.level === level && v.serial === serial && v.miner === miner);
const paramsOf = (v) => ({ chainId: V.chainId, collection: V.collection, miner: v.miner, level: v.level, serial: v.serial });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60000) => {
  const t0 = Date.now();
  for (;;) {
    const r = await fn();
    if (r) return r;
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await sleep(20);
  }
};
const waitSolved = (client, id) => new Promise((resolve, reject) => {
  const off = client.on('solved', (e) => { if (e.jobId === id) { off(); resolve(e.solution); } });
  client.on('error', (e) => { if (e.jobId === id) reject(new Error(e.error)); });
});

function checkSolution(s, v) {
  assert.equal(BigInt(s.counter), BigInt(v.counter));
  assert.equal(s.n, v.n);
  assert.equal(s.k, v.k);
  assert.equal(s.commit, v.commit);
  assert.equal(s.root, v.root);
  assert.deepEqual(decodeMint(s.calldata), { level: BigInt(v.level), serial: BigInt(v.serial), counter: BigInt(v.counter), n: BigInt(v.n), k: BigInt(v.k) });
  assert.equal(s.submitted, false);
}

test('MemoryStorage: put/get/list(prefix)/deletePrefix, values are copies', async () => {
  const s = new MemoryStorage();
  await s.put('dps', 'r:00000001', { dps: ['b'] });
  await s.put('dps', 'r:00000000', { dps: ['a'] });
  await s.put('dps', 'q:00000000', { dps: ['c'] });
  assert.deepEqual((await s.list('dps', 'r:')).map(([k]) => k), ['r:00000000', 'r:00000001']);
  const v = await s.get('dps', 'r:00000000');
  v.dps.push('x');
  assert.deepEqual((await s.get('dps', 'r:00000000')).dps, ['a']);
  await s.deletePrefix('dps', 'r:');
  assert.equal((await s.list('dps')).length, 1);
});

test('end to end: a level-40 lock from parameters to verified calldata (search + solve + reference check)', async () => {
  const v = vec(40);
  const client = new MinerClient({ storage: new MemoryStorage(), engine: 'wasm', threads: 2, searchThreads: 2 });
  await client.init();
  const events = { job: [], search: 0, solve: 0 };
  client.on('job', (e) => events.job.push(e.job.status));
  client.on('progress', (e) => { events[e.phase]++; });
  const job = await client.addJob(paramsOf(v));
  const sol = await waitSolved(client, job.id);
  checkSolution(sol, v);
  assert.deepEqual(events.job.filter((s, i, a) => s !== a[i - 1]), ['queued', 'searching', 'solving', 'solved']);
  assert.ok(events.search >= 53, 'one search progress event per counter at least');
  assert.equal(client.getJob(job.id).status, 'solved');
  assert.equal(client.listSolutions({ includeSubmitted: false }).length, 1);
  await client.markSubmitted(sol.id, { txHash: '0x' + '11'.repeat(32) });
  assert.equal(client.listSolutions({ includeSubmitted: false }).length, 0);
  assert.equal(client.listSolutions().length, 1, 'submitted solutions are kept');
  assert.deepEqual(client.takenSerials(paramsOf(v)), [0n]);
  await client.close();
});

test('kill mid-solve, reload from storage, finish: same answer, saved progress reused', async (t) => {
  const v = vec(54);
  const data = new Map();
  const c1 = new MinerClient({ storage: new MemoryStorage(data), engine: 'wasm', threads: 2, walksPerThread: 64, checkpointMs: 100 });
  await c1.init();
  const job = await c1.addJob(paramsOf(v));
  let solvedEarly = false;
  c1.on('solved', () => { solvedEarly = true; });
  // wait until a checkpoint with distinguished points is in storage, then kill without saving
  const saved = await until(async () => {
    const j = await c1.storage.get('jobs', job.id);
    return j?.rho?.dpCount > 0 ? j : solvedEarly ? 'solved' : null;
  });
  c1.kill();
  if (saved === 'solved') { t.diagnostic('solved before the first checkpoint; resume not exercised'); return; }
  assert.equal(saved.status, 'solving');
  assert.equal(saved.lock.counter, String(v.counter));
  const chunks = (await c1.storage.list('dps', saved.lock.root + ':')).length;
  assert.ok(chunks >= 1);

  const c2 = new MinerClient({ storage: new MemoryStorage(data), engine: 'wasm', threads: 3, walksPerThread: 64, checkpointMs: 100 });
  let firstOps = null;
  c2.on('progress', (e) => { if (e.phase === 'solve' && firstOps === null) firstOps = e.ops; });
  const solved = waitSolved(c2, job.id);
  await c2.init(); // the job was 'solving' when killed: it is queued and resumed
  const sol = await solved;
  checkSolution(sol, v);
  assert.ok(firstOps === null || firstOps >= saved.rho.ops, 'resumed with the saved operation count');
  t.diagnostic(`killed after ${saved.rho.ops} ops / ${saved.rho.dpCount} DPs; finished after ${sol.ops} ops`);
  assert.equal((await c2.storage.list('dps', saved.lock.root + ':')).length, 0, 'DP chunks are deleted once solved');
  await c2.close();
});

test('kill mid-search, reload, the search continues and finds the same counter (level 80); pause after it', async () => {
  const v = V.orderOnly.find((x) => x.level === 80);
  const data = new Map();
  const c1 = new MinerClient({ storage: new MemoryStorage(data), engine: 'wasm', threads: 2, searchThreads: 2, checkpointMs: 50 });
  await c1.init();
  const job = await c1.addJob(paramsOf(v));
  const saved = await until(async () => {
    const j = await c1.storage.get('jobs', job.id);
    return j && BigInt(j.search.next) >= 10n ? j : null;
  });
  c1.kill();
  assert.equal(saved.status, 'searching');
  assert.ok(BigInt(saved.search.next) < BigInt(v.counter));

  const c2 = new MinerClient({ storage: new MemoryStorage(data), engine: 'wasm', threads: 2, searchThreads: 2, checkpointMs: 50 });
  const firstCounter = new Promise((r) => { const off = c2.on('progress', (e) => { if (e.phase === 'search') { off(); r(BigInt(e.tried)); } }); });
  const found = new Promise((r) => c2.on('progress', (e) => { if (e.phase === 'search' && e.done) r(e); }));
  await c2.init();
  assert.ok((await firstCounter) > BigInt(saved.search.tried), 'counters already tried are not repeated');
  const f = await found;
  assert.equal(f.counter, String(v.counter));
  const paused = await c2.pause(job.id); // do not solve 80 bits in a test
  assert.equal(paused.status, 'paused');
  assert.equal(paused.lock.counter, String(v.counter));
  assert.equal(paused.lock.n, v.n);
  await c2.close();
});

test('queue: several jobs run one after another; a paused queued job waits until resumed', async () => {
  const a = vec(40, 0), b = vec(40, 1), c = V.accepted.find((x) => x.level === 41);
  const client = new MinerClient({ storage: new MemoryStorage(), engine: 'wasm', threads: 2, searchThreads: 2 });
  await client.init();
  const order = [];
  client.on('job', (e) => { if (e.job.status === 'searching') order.push(e.job.params.serial + '/' + e.job.params.level); });
  const ja = await client.addJob(paramsOf(a));
  const jb = await client.addJob(paramsOf(b));
  const jc = await client.addJob(paramsOf(c));
  await client.pause(jc.id);
  assert.equal(client.getJob(jc.id).status, 'paused');
  const sa = waitSolved(client, ja.id), sb = waitSolved(client, jb.id);
  checkSolution(await sa, a);
  checkSolution(await sb, b);
  assert.deepEqual(order, ['0/40', '1/40']);
  assert.equal(client.getJob(jc.id).status, 'paused');
  const sc = waitSolved(client, jc.id);
  await client.resume(jc.id);
  checkSolution(await sc, c);
  assert.equal(client.listSolutions().length, 3);
  // adding the same lock again returns the existing job
  assert.equal((await client.addJob(paramsOf(a))).status, 'solved');
  await client.remove(ja.id);
  assert.equal(client.getJob(ja.id), undefined);
  assert.equal(client.listSolutions().length, 3, 'removing a job keeps its solution');
  await client.close();
});

// ---------------------------------------------------------------- GPU lanes without a GPU

/** Stand-in for WebGpuEngine with the same async interface, backed by the wasm engine. */
async function fakeGpuEngine(spec, walks) {
  const e = await WasmEngine.create(spec);
  if (typeof walks === 'number') {
    const n = normalizeInstance(spec.instance).n, r = () => 1n + randBelow(n - 1n);
    e.addWalksSeq(walks, { a0: r(), b0: r(), ca: r(), cb: r() });
  } else e.addWalks(walks);
  return {
    name: 'fake-gpu',
    runRaw: async (steps) => { await sleep(0); return e.runRaw(steps); }, // a real GPU readback yields to the event loop
    exportWalks: async () => e.exportWalks(),
    getStats: () => e.getStats(),
    destroy: () => {},
  };
}

function randomInstance(bits) {
  const c = normalizeInstance(curve(bits));
  const k = 1n + randBelow(c.n - 1n);
  const P = new Curve(c).mul(k, { x: c.gx, y: c.gy });
  return { inst: { ...c, px: P.x, py: P.y }, k };
}

test('hybrid mode: one GPU lane plus wasm workers solves, snapshots and resumes', async (t) => {
  const { inst, k } = randomInstance(52);
  const opts = { engine: 'hybrid', threads: 3, walksPerThread: 64, gpuWalks: 1024, minGpuDpBits: 6, createGpuEngine: fakeGpuEngine };
  const m1 = new Miner(inst, opts);
  const p1 = m1.solve();
  await sleep(150);
  m1.stop();
  const r1 = await p1;
  if (r1.status === 'solved') { assert.equal(r1.k, k); t.diagnostic('solved before stop; resume not exercised'); return; }
  assert.deepEqual(m1.laneKinds, ['webgpu', 'cpu', 'cpu']);
  const snap = JSON.parse(JSON.stringify(await m1.snapshot()));
  m1.destroy();
  assert.equal(snap.walks.length, 1024 + 2 * 64);
  assert.equal(snap.dpBits >= 6, true);
  const m2 = new Miner(inst, { ...opts, state: snap });
  const r2 = await m2.solve();
  assert.equal(r2.status, 'solved');
  assert.equal(r2.k, k);
  t.diagnostic(`hybrid resumed from ${snap.ops} ops, ${snap.dps.length} DPs`);
});

test('GPU refusal and failure fall back to wasm workers; WebGpuEngine refuses L > 6 before touching a GPU', async () => {
  const c256 = normalizeInstance(curve(256));
  const spec = makeSpec({ ...c256, px: c256.gx, py: c256.gy }, { dpBits: 14 });
  assert.equal(spec.L, 8);
  assert.match(WebGpuEngine.unsupported(spec), /fields up to 192 bits/);
  await assert.rejects(WebGpuEngine.create(spec, 16), UnsupportedError);
  for (const engine of ['webgpu', 'hybrid']) {
    const { inst, k } = randomInstance(40);
    const reasons = [];
    const m = new Miner(inst, {
      engine, threads: 2, walksPerThread: 64, gpuWalks: 1024,
      createGpuEngine: (s, w) => WebGpuEngine.create({ ...s, L: 8 }, w), // what a 256-bit lock would do
      onFallback: (r) => reasons.push(r),
    });
    const r = await m.solve();
    assert.equal(r.k, k);
    assert.equal(reasons.length, 1);
    assert.match(reasons[0], /192 bits/);
  }
});

test("MinerClient engine 'auto' picks hybrid when a (cross-checked) GPU engine is available and the level is high enough", async () => {
  const v = vec(44);
  const engines = [];
  const client = new MinerClient({ storage: new MemoryStorage(), engine: 'auto', threads: 2, gpu: { minBits: 44, walks: 1024, minDpBits: 6 }, createGpuEngine: fakeGpuEngine });
  client.on('engine', (e) => engines.push(e.engine));
  await client.init();
  const job = await client.addJob(paramsOf(v));
  checkSolution(await waitSolved(client, job.id), v);
  assert.deepEqual(engines, ['hybrid']);
  await client.close();
  const c2 = new MinerClient({ storage: new MemoryStorage(), engine: 'auto', threads: 2 });
  assert.equal((await (await c2.init(), c2.planEngine({ p: 2n ** 61n - 1n }))).engine, 'wasm', 'no WebGPU in Node: wasm');
});

test('loading a saved rho state with very large DP chunks (no argument-spread limits)', async () => {
  const client = new MinerClient({ storage: new MemoryStorage(), engine: 'wasm', autoStart: false });
  await client.init();
  const big = Array.from({ length: 300000 }, (_, i) => `${i.toString(16)},1,1`);
  await client.storage.put('dps', 'r:00000000', { dps: big });
  await client.storage.put('dps', 'r:00000001', { dps: ['ff,2,2'] });
  await client.storage.put('dps', 'r:00000002', { dps: ['orphan written before a crash'] });
  const st = await client.loadRhoState({ lock: { root: 'r' }, rho: { dpBits: 3, ops: 5, elapsedMs: 1, walks: [], dpCount: 300001, chunks: 2 } }, { p: 7n, a: 0n, b: 1n, gx: 1n, gy: 1n, n: 5n, px: 1n, py: 1n });
  assert.equal(st.dps.length, 300001);
  assert.equal(st.dps[300000], 'ff,2,2');
});
