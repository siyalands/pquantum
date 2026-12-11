// SPEC 8.1 calldata, SPEC 9 controller (both worked tables), SPEC 10 epochs, SPEC 18.5 policy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeMint, decodeMint, MINT_SELECTOR, mintSelectorFromSignature } from '../src/calldata.js';
import {
  currentLevel, requiredBits, unitsToBits, epochOf, createdBefore, tokensLeftInEpoch, floorBits, levelAccepted, acceptedAt,
  chooseLevel, solutionStatus, nextSerial, remainingWork, expectedOps, MINT_STEP,
} from '../src/policy.js';

const V = JSON.parse(readFileSync(new URL('../../sim/results/lock_vectors.json', import.meta.url)));

test('mint calldata: selector, 164 bytes, word layout, round trip, range checks', () => {
  assert.equal(mintSelectorFromSignature(), MINT_SELECTOR);
  assert.equal(MINT_SELECTOR, '0x20895295');
  const v = V.accepted.find((x) => x.level === 54 && x.serial === 0);
  const data = encodeMint({ level: v.level, serial: v.serial, counter: v.counter, n: v.n, k: v.k });
  assert.equal((data.length - 2) / 2, 164);
  const words = data.slice(10).match(/.{64}/g);
  assert.equal(words.length, 5);
  assert.equal(BigInt('0x' + words[0]), 54n);
  assert.equal(BigInt('0x' + words[3]), BigInt(v.n));
  assert.equal(BigInt('0x' + words[4]), BigInt(v.k));
  assert.deepEqual(decodeMint(data), { level: 54n, serial: 0n, counter: BigInt(v.counter), n: BigInt(v.n), k: BigInt(v.k) });
  assert.throws(() => encodeMint({ level: 65536, serial: 0, counter: 0, n: 1, k: 1 }), /uint16/);
  assert.throws(() => encodeMint({ level: 40, serial: 1n << 64n, counter: 0, n: 1, k: 1 }), /uint64/);
  assert.throws(() => encodeMint({ level: 40, serial: 0, counter: 0, n: 1 }), /missing k/);
  assert.throws(() => decodeMint('0x12345678' + '00'.repeat(160)), /not a mint/);
});

test('controller: SPEC 9 worked table (START 54, LAUNCH 86)', () => {
  const S = 54;
  let st = { storedLevel: 240 * 86, lastMintTime: 0, startBits: S };
  const rows = [[0, 20640, 86], [600, 20040, 84], [960, 19680, 82]];
  for (const [t, units, req] of rows) {
    assert.equal(currentLevel(st, 0, t), units, `t=${t}`);
    assert.equal(requiredBits(st, 0, t), req);
  }
  assert.ok(!levelAccepted(81, currentLevel(st, 0, 960)) && levelAccepted(82, currentLevel(st, 0, 960)));
  const mint = (t) => { st = { ...st, storedLevel: currentLevel(st, 0, t) + MINT_STEP, lastMintTime: t }; };
  mint(960); assert.equal(st.storedLevel, 19740);
  assert.equal(currentLevel(st, 0, 972), 19728); assert.equal(requiredBits(st, 0, 972), 83);
  assert.ok(!levelAccepted(82, 19728) && levelAccepted(83, 19728));
  mint(972); assert.equal(st.storedLevel, 19788);
  assert.equal(currentLevel(st, 0, 1200), 19560); assert.equal(requiredBits(st, 0, 1200), 82);
  mint(1200); assert.equal(st.storedLevel, 19620);
  assert.equal(currentLevel(st, 0, 1212), 19608);
  mint(1212); assert.equal(st.storedLevel, 19668);
  assert.equal(currentLevel(st, 0, 1224), 19656);
  mint(1224); assert.equal(st.storedLevel, 19716);
  assert.equal(currentLevel(st, 0, 10224), 12960); assert.equal(requiredBits(st, 0, 10224), 54);
});

test('controller: SPEC 9 relief table (epoch 3, floor 60)', () => {
  const T = 1000000;
  let st = { storedLevel: 14437, lastMintTime: T, startBits: 54 };
  const exp = [[12, 14425, 61], [3600, 14400, 60], [3601, 14399, 60], [3840, 14160, 59], [3841, 14159, 59], [4080, 13920, 58], [50000, 13920, 58]];
  for (const [dt, units, req] of exp) {
    assert.equal(currentLevel(st, 3, T + dt), units, `T+${dt}`);
    assert.equal(requiredBits(st, 3, T + dt), req);
  }
  st = { ...st, storedLevel: currentLevel(st, 3, T + 3841) + MINT_STEP, lastMintTime: T + 3841 };
  assert.equal(st.storedLevel, 14219);
  assert.equal(currentLevel(st, 3, T + 3853), 14400);
  assert.equal(unitsToBits(14400), 60);
  // a level-59 solution waits for the relief again; acceptedAt finds when
  const at = acceptedAt(59, st, 3, T + 3853);
  assert.ok(levelAccepted(59, currentLevel(st, 3, at)) && !levelAccepted(59, currentLevel(st, 3, at - 1)));
  assert.equal(acceptedAt(53, st, 3, T + 3853), Infinity);
});

test('epochs (SPEC 10)', () => {
  const cases = [[1, 0], [8, 0], [9, 1], [24, 1], [25, 2], [56, 2], [8185, 10], [16376, 10]];
  for (const [id, e] of cases) assert.equal(epochOf(id), e, `epochOf(${id})`);
  assert.equal(createdBefore(10), 8184);
  assert.equal(tokensLeftInEpoch(0), 8);
  assert.equal(tokensLeftInEpoch(10), 14);
  assert.equal(floorBits(3, 54), 60);
  assert.equal(floorBits(200, 54), 256);
});

test('level policy (SPEC 18.5), solution status, serials, ETA model', async () => {
  const exp = (b) => expectedOps(b) / 1e7; // a 10 M ops/s miner
  assert.deepEqual(chooseLevel({ requiredBits: 63, epoch: 2, startBits: 54, expectedSeconds: exp }), { level: 63, reason: 'required level' });
  // on the floor (58 in epoch 2) with plenty of time: stay
  assert.equal(chooseLevel({ requiredBits: 58, epoch: 2, startBits: 54, expectedSeconds: exp, epochEndsInSeconds: 3600 }).level, 58);
  // on the floor and the 1.7x finish time is after the epoch ends: next floor
  assert.equal(chooseLevel({ requiredBits: 58, epoch: 2, startBits: 54, expectedSeconds: exp, epochEndsInSeconds: 1 }).level, 60);
  assert.equal(solutionStatus({ level: 60 }, { currentLevelUnits: 14400, serialUsed: false }), 'ready');
  assert.equal(solutionStatus({ level: 59 }, { currentLevelUnits: 14400, serialUsed: false }), 'wait-level');
  assert.equal(solutionStatus({ level: 70 }, { currentLevelUnits: 14400, serialUsed: true }), 'used');
  const used = new Set([0n, 1n, 3n]);
  assert.equal(await nextSerial(async (s) => used.has(s), [2n]), 4n);
  assert.equal(await nextSerial((s) => used.has(s)), 2n);
  const r0 = remainingWork(0, 1000);
  assert.ok(Math.abs(r0.mean - 1000) < 1, 'remaining at start = mean');
  assert.ok(Math.abs(r0.p90 - 1000 * 1.712) < 5, 'p90 about 1.71x mean');
  const r1 = remainingWork(2000, 1000);
  assert.ok(r1.mean > 0 && r1.mean < 400, 'never zero, shrinks after the mean');
});
