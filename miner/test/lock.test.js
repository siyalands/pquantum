// SPEC 4-7, 13 and 19.1: the miner's derivation against sim/results/lock_vectors.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  TAGS, primeOf, lockRoot, deriveLock, mrBase, isPrimeSpec, hasseOk, orderProblem, verifyLock,
  commitOf, seedFrom, seedFallback, hex32, toHex,
} from '../src/lock.js';
import { keccak256, bytesToHex } from '../src/keccak.js';
import { isqrt, bitLength } from '../src/bigint.js';
import { findCounter, WasmOrder } from '../src/order.js';

const V = JSON.parse(readFileSync(new URL('../../sim/results/lock_vectors.json', import.meta.url)));
const TABLE = JSON.parse(readFileSync(new URL('../../curves/table.json', import.meta.url)));
const base = (v) => ({ chainId: V.chainId, collection: V.collection, miner: v.miner, level: v.level, serial: v.serial, counter: v.counter });

test('vector file format and tags (SPEC 4.2)', () => {
  assert.equal(V.format, 'lock-vectors');
  assert.equal(V.version, 1);
  assert.equal(V.mrRounds, 16);
  assert.equal(V.embedMax, 32);
  for (const [name, value] of Object.entries(V.tags)) assert.equal(hex32(TAGS[name]), value, name);
  assert.equal(hex32(TAGS.TAG_ROOT), '0xefc0f600acc9d513bdf923e6b1e0c4cb13579ae86af9f7aa5ba260d63fe59524');
  assert.equal(Object.keys(V.tags).length, 8);
});

test('prime table = curves/table.json; primes.bin SHA-256 and PRIMES_CODEHASH of SPEC 3.1/4.3', () => {
  const bin = new Uint8Array(217 * 32);
  for (let b = 40; b <= 256; b++) {
    const row = TABLE.curves.find((c) => c.bits === b);
    const p = primeOf(b);
    assert.equal(p, BigInt(row.p), `p_${b}`);
    assert.equal(bitLength(p), b, `bits of p_${b}`);
    assert.equal(p % 4n, 3n);
    // p + 1 + 2 sqrt(p) < 2^b: an order never needs more bits than its level
    assert.ok(p + 1n + 2n * isqrt(p) + 2n < 1n << BigInt(b), `Hasse bound fits ${b} bits`);
    let x = p;
    for (let i = 31; i >= 0; i--) { bin[32 * (b - 40) + i] = Number(x & 0xffn); x >>= 8n; }
  }
  assert.equal(createHash('sha256').update(bin).digest('hex'), 'bd363412b82711929f25d48947525ea5ed802c179c09defebedf507efe384954');
  const code = new Uint8Array(1 + bin.length);
  code.set(bin, 1);
  assert.equal(bytesToHex(keccak256(code)), '0xe0f16b1a85d22e366bfff0b46e3cc30e42e723c7a54ce761c67ee3b2b6240ef3');
  assert.throws(() => primeOf(39), /BadLevel/);
  assert.throws(() => primeOf(257), /BadLevel/);
});

test('Miller-Rabin bases example (SPEC 6.3)', () => {
  const n = BigInt(V.mrBasesExample.n);
  V.mrBasesExample.bases.forEach((b, i) => assert.equal(toHex(mrBase(n, i)), b, `base ${i}`));
});

test('accepted vectors: root, b, G, P, increments, order proof, k, commit, seeds', () => {
  assert.equal(V.accepted.length, 9);
  for (const v of V.accepted) {
    const params = base(v);
    const lock = deriveLock(params);
    const tag = `${v.level}/${v.miner.slice(0, 6)}/${v.serial}`;
    assert.equal(hex32(lockRoot(params)), v.root, 'root ' + tag);
    assert.equal(toHex(lock.p), v.p, 'p ' + tag);
    assert.equal(toHex(lock.b), v.b, 'b ' + tag);
    assert.equal(toHex(lock.gx), v.Gx); assert.equal(toHex(lock.gy), v.Gy);
    assert.equal(toHex(lock.px), v.Px); assert.equal(toHex(lock.py), v.Py);
    assert.equal(lock.gIncrements, v.gIncrements); assert.equal(lock.pIncrements, v.pIncrements);
    assert.equal(orderProblem(lock, BigInt(v.n)), null, 'order ' + tag);
    const r = verifyLock(params, BigInt(v.n), BigInt(v.k));
    assert.equal(r.error, null, tag + ' ' + r.detail);
    assert.equal(hex32(r.commit), v.commit, 'commit ' + tag);
    assert.equal(hex32(commitOf(lock.root, BigInt(v.k))), v.commit);
    assert.equal(hex32(seedFrom(r.commit, v.blockhash)), v.seed, 'seed ' + tag);
    assert.equal(hex32(seedFallback(r.commit)), v.seedFallback, 'fallback ' + tag);
  }
});

test('the SPEC 19.1 example vector in full', () => {
  const params = { chainId: 1, collection: '0x00000000000000000000000000000000000c0117', miner: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', level: 54, serial: 0, counter: 0 };
  const lock = deriveLock(params);
  assert.equal(toHex(lock.p), '0x2957b14c85a63f');
  assert.equal(hex32(lock.root), '0xcf3b460d1f597b15744f17c36ffd24513e936c62e5019d3cda8acbff610512ab');
  assert.equal(toHex(lock.b), '0x68c5ecad2466c');
  assert.deepEqual([toHex(lock.gx), toHex(lock.gy), lock.gIncrements], ['0x2134352e8486d3', '0xd728d97e8ea1e', 0]);
  assert.deepEqual([toHex(lock.px), toHex(lock.py), lock.pIncrements], ['0x4e662a99dd107', '0x1d6353c8664d31', 1]);
  const r = verifyLock(params, 0x2957b14e4e2d0fn, 0xaa0812e65dc0n);
  assert.equal(r.error, null);
  assert.equal(hex32(r.commit), '0xa704d72ebcf7d9c1951e726ca3ef0063721439ff3743c5d87aeb7e4d2818a3ad');
  assert.equal(hex32(seedFrom(r.commit, '0x948ccad1a0794653c620b82d23e1c4082816e46160ca2d86ffbade46e93f1f4d')), '0x6ed01971bda3c7c189a2fb689ced0f4832db218fcdecd1b2c6647fed228ce464');
  assert.equal(hex32(seedFallback(r.commit)), '0x73f4f372f30fc5b9d7a92f9556d3ff40c3e604a746916541d6d7bea2ccceef82');
});

test('order-only vectors (72..256 bits): derivation and order proof pass; k = n - 1 is BadSolution', () => {
  assert.equal(V.orderOnly.length, 9);
  for (const v of V.orderOnly) {
    const params = base(v);
    const lock = deriveLock(params);
    assert.equal(hex32(lock.root), v.root);
    assert.equal(toHex(lock.b), v.b);
    assert.equal(toHex(lock.gx), v.Gx); assert.equal(toHex(lock.gy), v.Gy);
    assert.equal(toHex(lock.px), v.Px); assert.equal(toHex(lock.py), v.Py);
    assert.equal(lock.gIncrements, v.gIncrements); assert.equal(lock.pIncrements, v.pIncrements);
    assert.equal(orderProblem(lock, BigInt(v.n)), null, `order ${v.level}`);
    assert.equal(verifyLock(params, BigInt(v.n), BigInt(v.n) - 1n).error, 'BadSolution', `k = n-1 at ${v.level}`);
  }
});

test('rejected vectors: verifyLock returns the expected error for each', () => {
  assert.equal(V.rejected.length, 20);
  for (const v of V.rejected) {
    const r = verifyLock(base(v), BigInt(v.n), BigInt(v.k));
    assert.equal(r.error, v.expect, `${v.level} ${v.name}: ${r.detail}`);
  }
  // the composite-order negative must fail exactly in the primality test, as the vector says
  const comp = V.rejected.find((v) => v.name.startsWith('odd composite'));
  assert.equal(isPrimeSpec(BigInt(comp.n)), false);
  assert.ok(hasseOk(BigInt(comp.n), primeOf(comp.level)));
});

test('curve search reproduces the counter and n of every vector up to 80 bits (wasm BSGS)', async () => {
  const eng = await WasmOrder.create();
  const all = [...V.accepted, ...V.orderOnly.filter((v) => v.level <= 80)];
  for (const v of all) {
    const { counter, ...params } = base(v);
    const r = await findCounter(params, { engine: eng });
    assert.equal(r.counter, BigInt(v.counter), `counter at ${v.level}`);
    assert.equal(toHex(r.n), v.n, `n at ${v.level}`);
  }
});

test('lockRoot rejects serial/counter outside uint64; verifyLock never throws on bad input', () => {
  const p = { chainId: 1, collection: V.collection, miner: V.accepted[0].miner, level: 40, serial: 1n << 64n, counter: 0 };
  assert.throws(() => lockRoot(p), /uint64/);
  assert.equal(verifyLock({ ...p, serial: 0, level: 39 }, 7n, 1n).error, 'BadLevel');
});
