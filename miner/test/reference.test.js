import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, bytesToHex } from '../src/keccak.js';
import { Curve, validateInstance, verifySolution, lockOf, instanceForAddress, normalizeInstance } from '../src/curve.js';
import { mod } from '../src/bigint.js';
import { curves, curve } from './helpers.js';

test('keccak256 vectors', () => {
  assert.equal(bytesToHex(keccak256('')), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(bytesToHex(keccak256('abc')), '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
});

test('every test curve validates (n prime, n*G = O, n > 4 sqrt p, known k)', () => {
  for (const c of curves) {
    validateInstance(c);
    assert.ok(verifySolution(c, c.k), `k for ${c.bits}`);
    assert.ok(!verifySolution(c, BigInt(c.k) + 1n));
  }
});

test('brute-force point count equals n on tiny curves', () => {
  for (const bits of [12, 14]) {
    const c = normalizeInstance(curve(bits));
    let count = 1n; // infinity
    for (let x = 0n; x < c.p; x++) {
      const r = mod(x * x * x + c.a * x + c.b, c.p);
      if (r === 0n) count += 1n;
      else if (mod(r ** ((c.p - 1n) / 2n), c.p) === 1n) count += 2n;
    }
    assert.equal(count, c.n, `bits ${bits}`);
  }
});

test('jacobian mul agrees with repeated affine addition', () => {
  const c = normalizeInstance(curve(16));
  const E = new Curve(c);
  const G = { x: c.gx, y: c.gy };
  let Q = null;
  for (let k = 1n; k < 300n; k++) {
    Q = E.add(Q, G);
    assert.deepEqual(E.mul(k, G), Q);
  }
  assert.equal(E.mul(c.n, G), null);
});

test('lockOf follows Lock.sol: x from keccak(address) mod p, try-and-increment, y = rhs^((p+1)/4)', () => {
  for (const bits of [40, 64, 128, 256]) {
    const c = curve(bits);
    const P = lockOf('0x' + '11'.repeat(20), c);
    const inst = instanceForAddress(c, '0x' + '11'.repeat(20));
    assert.ok(new Curve(c).isOnCurve(P));
    assert.equal(inst.px, P.x);
  }
});
