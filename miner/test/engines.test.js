import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSpec } from '../src/spec.js';
import { JsEngine } from '../src/engines/js-engine.js';
import { WasmEngine } from '../src/engines/wasm-engine.js';
import { Collector } from '../src/collector.js';
import { Curve, normalizeInstance } from '../src/curve.js';
import { curve } from './helpers.js';

// fixed start scalars so the run is reproducible
const starts = (n, cnt) => Array.from({ length: cnt }, (_, i) => ({ a: (BigInt(i) * 0x9e3779b97f4a7c15n + 7n) % n, b: (BigInt(i) * 0xbf58476d1ce4e5b9n + 11n) % n || 1n }));

for (const bits of [16, 24, 40, 64, 66, 96, 128, 192, 256]) {
  test(`js and wasm walks are bit-identical (${bits} bits)`, async () => {
    const c = curve(bits);
    const spec = makeSpec(c, { dpBits: bits < 30 ? 2 : 3 });
    const pairs = starts(BigInt(c.n), 12);
    const js = await JsEngine.create(spec);
    const wa = await WasmEngine.create(spec, { seed: 1 });
    js.addWalks(pairs);
    wa.addWalks(pairs);
    const steps = bits <= 24 ? 4000 : 300;
    const d1 = js.run(steps), d2 = wa.run(steps);
    assert.equal(d1.length, d2.length);
    assert.deepEqual(d2, d1);
    assert.deepEqual(wa.exportWalks(), js.exportWalks());
    const s1 = js.getStats(), s2 = wa.getStats();
    assert.equal(s2.esc2, s1.esc2);
    assert.equal(s2.restarts, 0);
    // every DP is A*G + B*P with the reported x (reference check)
    const col = new Collector(c);
    for (const dp of d2.slice(0, 20)) assert.ok(col.checkDp(dp.x, dp.a, dp.b));
  });
}

test('cycle escapes happen and stay consistent (tiny curve, long run)', async () => {
  const c = curve(20);
  const spec = makeSpec(c, { dpBits: 6 });
  const pairs = starts(BigInt(c.n), 8);
  const js = await JsEngine.create(spec);
  const wa = await WasmEngine.create(spec, { seed: 1 });
  js.addWalks(pairs); wa.addWalks(pairs);
  js.run(20000); wa.run(20000);
  const s = wa.getStats();
  assert.ok(s.esc2 > 0, 'expected some 2-cycle escapes');
  assert.deepEqual(wa.exportWalks(), js.exportWalks());
  assert.equal(wa.getStats().esc4, js.getStats().esc4);
  // walk invariant: the exported (A,B) reproduce a point (sanity: not infinity)
  const E = new Curve(c), inst = normalizeInstance(c);
  for (const { a, b } of wa.exportWalks()) {
    const Q = E.add(E.mul(a, { x: inst.gx, y: inst.gy }), E.mul(b, { x: inst.px, y: inst.py }));
    assert.notEqual(Q, null);
  }
});

test('progression starts (addWalksSeq) give correct representations', async () => {
  for (const bits of [40, 96]) {
    const c = curve(bits);
    const spec = makeSpec(c, { dpBits: 3 });
    const n = BigInt(c.n);
    const wa = await WasmEngine.create(spec, { seed: 3 });
    wa.addWalksSeq(64, { a0: 5n, b0: 7n, ca: n - 3n, cb: 11n });
    const walks = wa.exportWalks();
    assert.equal(walks.length, 64);
    // coefficients follow the progression up to the canonical sign
    for (let i = 0; i < 64; i++) {
      const a = (5n + BigInt(i) * (n - 3n)) % n;
      assert.ok(walks[i].a === a || walks[i].a === (n - a) % n);
    }
    // same walks started the slow way behave identically
    const js = await JsEngine.create(spec);
    js.addWalks(walks);
    assert.deepEqual(wa.run(200), js.run(200));
  }
});
