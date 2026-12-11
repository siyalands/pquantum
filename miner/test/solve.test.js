import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Curve, normalizeInstance, verifySolution } from '../src/curve.js';
import { randBelow } from '../src/bigint.js';
import { makeSpec } from '../src/spec.js';
import { JsEngine } from '../src/engines/js-engine.js';
import { WasmEngine } from '../src/engines/wasm-engine.js';
import { Collector } from '../src/collector.js';
import { Miner } from '../src/miner.js';
import { curve } from './helpers.js';

function bruteForceLog(inst) {
  const E = new Curve(inst);
  const G = { x: inst.gx, y: inst.gy };
  let Q = G;
  for (let k = 1n; k < inst.n; k++) {
    if (Q.x === inst.px && Q.y === inst.py) return k;
    Q = E.add(Q, G);
  }
  throw new Error('no log');
}

/** Fresh random target P = k*G on a test curve. */
function randomInstance(bits) {
  const c = normalizeInstance(curve(bits));
  const k = 1n + randBelow(c.n - 1n);
  const P = new Curve(c).mul(k, { x: c.gx, y: c.gy });
  return { inst: { ...c, px: P.x, py: P.y }, k };
}

async function solveSingleThread(E, inst, walks, dpBits) {
  const spec = makeSpec(inst, { dpBits });
  const eng = await E.create(spec, { seed: 5 });
  const n = inst.n;
  eng.addWalks(Array.from({ length: walks }, () => ({ a: 1n + randBelow(n - 1n), b: 1n + randBelow(n - 1n) })));
  const col = new Collector(inst);
  for (let it = 0; it < 1e6; it++) {
    for (const dp of eng.run(16)) {
      const k = col.add(dp);
      if (k !== null) return k;
    }
  }
  throw new Error('not solved');
}

test('tiny curves: js and wasm rho agree with brute force (12..18 bits, many targets)', async () => {
  for (const bits of [12, 14, 16, 18]) {
    for (let rep = 0; rep < 6; rep++) {
      const { inst } = randomInstance(bits);
      const want = bruteForceLog(inst);
      const kj = await solveSingleThread(JsEngine, inst, 4, 0);
      const kw = await solveSingleThread(WasmEngine, inst, 8, 1);
      assert.equal(kj, want, `js ${bits}`);
      assert.equal(kw, want, `wasm ${bits}`);
    }
  }
});

test('small target values and P = -G edge cases', async () => {
  const c = normalizeInstance(curve(20));
  const E = new Curve(c);
  for (const k of [1n, 2n, 3n, c.n - 1n, c.n - 2n, c.n / 2n]) {
    const P = E.mul(k, { x: c.gx, y: c.gy });
    const inst = { ...c, px: P.x, py: P.y };
    assert.equal(await solveSingleThread(WasmEngine, inst, 16, 2), k);
  }
});

test('Miner solves 24..44-bit instances with wasm workers and returns the known k', async () => {
  for (const bits of [24, 32, 40, 44]) {
    const { inst, k } = randomInstance(bits);
    const m = new Miner(inst, { engine: 'wasm', threads: 4, walksPerThread: 64 });
    const r = await m.solve();
    assert.equal(r.status, 'solved');
    assert.equal(r.k, k);
    assert.ok(verifySolution(inst, r.k));
  }
});

test('Miner with the js engine in workers', async () => {
  const { inst, k } = randomInstance(28);
  const r = await new Miner(inst, { engine: 'js', threads: 2, walksPerThread: 8 }).solve();
  assert.equal(r.k, k);
});

test('stop / snapshot / JSON round trip / resume', async () => {
  const { inst, k } = randomInstance(48);
  const m1 = new Miner(inst, { engine: 'wasm', threads: 2, walksPerThread: 64 });
  const p1 = m1.solve();
  await new Promise((r) => setTimeout(r, 300));
  m1.stop();
  const r1 = await p1;
  if (r1.status === 'solved') { assert.equal(r1.k, k); return; } // too fast to interrupt
  const snap = JSON.parse(JSON.stringify(await m1.snapshot()));
  m1.destroy();
  assert.equal(snap.walks.length, 128);
  assert.ok(snap.dps.length > 0, 'some DPs saved');
  assert.ok(snap.ops > 0);
  const m2 = new Miner(inst, { engine: 'wasm', threads: 3, walksPerThread: 64, state: snap });
  const r2 = await m2.solve();
  assert.equal(r2.status, 'solved');
  assert.equal(r2.k, k);
  assert.ok(r2.ops > snap.ops);
});

test('collector rejects a corrupted DP and still solves', () => {
  const { inst, k } = randomInstance(24);
  const E = new Curve(inst);
  const n = inst.n;
  const col = new Collector(inst);
  const a1 = 5n, b1 = 7n;
  const Q = E.add(E.mul(a1, { x: inst.gx, y: inst.gy }), E.mul(b1, { x: inst.px, y: inst.py }));
  col.add({ x: Q.x, a: a1, b: b1 });
  assert.equal(col.add({ x: Q.x, a: 1n, b: 2n }), null); // bogus representation
  assert.equal(col.stats.badDps, 1);
  // a valid second representation of the same point: a2 = a1 + b1 k - b2 k
  const b2 = 11n, a2 = ((a1 + b1 * k - b2 * k) % n + n) % n;
  assert.equal(col.add({ x: Q.x, a: a2, b: b2 }), k);
});
