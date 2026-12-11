// Group order (BSGS, js and wasm) against brute-force point counts, the 2-torsion sieve,
// and the counter search of SPEC 6 / 18.2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modPow, isProbablePrime, mod } from '../src/bigint.js';
import { Curve } from '../src/curve.js';
import { countOrderJs, WasmOrder, hasTwoTorsion, evalCounter, findCounter } from '../src/order.js';

const legendre = (r, p) => (r === 0n ? 0 : modPow(r, (p - 1n) / 2n, p) === 1n ? 1 : -1);

function bruteCount(p, a, b) {
  let cnt = 1n;
  for (let x = 0n; x < p; x++) cnt += BigInt(1 + legendre(mod(x * x * x + a * x + b, p), p));
  return cnt;
}

function somePoint(p, a, b, start) {
  for (let x = start % p; ; x = (x + 1n) % p) {
    const r = mod(x * x * x + a * x + b, p);
    const y = modPow(r, (p + 1n) / 4n, p);
    if ((y * y) % p === r && y !== 0n) return { x, y };
  }
}

let W;
const wasm = async () => (W ??= await WasmOrder.create());

test('BSGS (js and wasm) and the 2-torsion sieve against brute-force counts on tiny curves', async () => {
  const w = await wasm();
  let primeOrders = 0, composites = 0;
  for (const p of [1019n, 4003n, 10007n]) {
    const a = p - 3n;
    for (let b = 1n; b < (p === 10007n ? 120n : 400n); b++) {
      if (mod(4n * a ** 3n + 27n * b * b, p) === 0n) continue;
      const N = bruteCount(p, a, b);
      assert.equal(hasTwoTorsion(b, p), N % 2n === 0n, `2-torsion p=${p} b=${b}`);
      const Q = somePoint(p, a, b, b * 7n);
      for (const [name, r] of [['js', countOrderJs({ p, a, Q })], ['wasm', w.count({ p, a, Q })], ['wasm small', w.count({ p, a, Q }, { maxBabyLog2: 2, lanes: 3 })]]) {
        const E = new Curve({ p, a, b });
        if (r.status === 'composite') { assert.ok(!isProbablePrime(N), `${name}: composite flag on prime order`); continue; }
        assert.equal(r.status, 'found', `${name} p=${p} b=${b}`);
        const m = p + 1n - r.t;
        assert.equal(E.mul(m, Q), null, `${name}: m*Q = O`);
        if (isProbablePrime(N)) assert.equal(m, N, `${name}: prime order found exactly (p=${p}, b=${b})`);
        else assert.ok(!isProbablePrime(m) || m === N, `${name}: composite order never reported as a different prime`);
      }
      if (isProbablePrime(N)) primeOrders++; else composites++;
    }
  }
  assert.ok(primeOrders > 50 && composites > 200, `${primeOrders} prime, ${composites} composite`);
});

test('wasm and js BSGS agree on random 40..72-bit curves (lane counts and table caps varied)', async () => {
  const w = await wasm();
  const ps = [0xe0048173ffn /* p_40 */, 0x2957b14c85a63fn /* p_54 */, 0x9c2f4cfc282b97b3a7n /* p_72 */];
  let checked = 0;
  for (const p of ps) {
    const a = p - 3n;
    for (let b = 5n, here = 0; here < 12; b += 13n) {
      if (hasTwoTorsion(b, p)) continue;
      here++;
      const Q = somePoint(p, a, b, b * 1000003n);
      const rw = w.count({ p, a, Q });
      const rw2 = w.count({ p, a, Q }, p < 1n << 56n ? { maxBabyLog2: 9, lanes: 17 } : { lanes: 1 });
      const E = new Curve({ p, a, b });
      for (const r of [rw, rw2]) {
        if (r.status === 'composite') continue;
        assert.equal(r.status, 'found');
        assert.equal(E.mul(p + 1n - r.t, Q), null);
      }
      if (p < 1n << 56n) {
        const rj = countOrderJs({ p, a, Q });
        if (rj.status === 'found' && isProbablePrime(p + 1n - rj.t)) assert.equal(rw.t, rj.t, 'same prime order js/wasm');
      }
      if (rw.status === 'found' && rw2.status === 'found' && isProbablePrime(p + 1n - rw.t)) assert.equal(rw.t, rw2.t);
      checked++;
    }
  }
  assert.ok(checked >= 30);
});

test('evalCounter: js and wasm engines give the same verdict per counter (level 40, 41)', async () => {
  const w = await wasm();
  const base = { chainId: 1, collection: '0x00000000000000000000000000000000000c0117', miner: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', serial: 5 };
  for (const level of [40, 41]) {
    for (let c = 0n; c < 30n; c++) {
      const params = { ...base, level, counter: c };
      const rj = evalCounter(params, 'js'), rw = evalCounter(params, w);
      assert.equal(rj.ok, rw.ok, `counter ${c}`);
      if (rj.ok) assert.equal(rj.n, rw.n);
    }
  }
});

test('findCounter: starts where told, returns the smallest valid counter at or after it', async () => {
  const params = { chainId: 1, collection: '0x00000000000000000000000000000000000c0117', miner: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', level: 40, serial: 0 };
  const seen = [];
  const r = await findCounter(params, { engine: await wasm(), onCounter: (x) => seen.push(x) });
  assert.equal(r.counter, 52n); // lock_vectors.json
  assert.equal(seen.filter((x) => x.ok).length, 1);
  assert.equal(seen.length, 53);
  assert.ok(seen.some((x) => x.reason === '2-torsion'));
  const r2 = await findCounter(params, { engine: await wasm(), start: 53 });
  assert.ok(r2.counter > 52n);
  assert.equal(evalCounter({ ...params, counter: r2.counter }, 'js').ok, true);
});
