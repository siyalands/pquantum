import { describe, expect, it } from 'vitest';
import * as M from './math';
// Cross-check with the miner's own implementation of SPEC 9/10 (miner/src/policy.js).
import * as P from 'pq-miner';

const E18 = 10n ** 18n;

describe('SPEC 10: epochs and price', () => {
  it('epochOf matches the examples', () => {
    expect([1n, 8n, 9n, 24n, 25n, 56n, 57n, 1016n, 1017n, 8185n, 16376n].map(M.epochOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 6, 7, 10, 10]);
    expect(M.epochOf(0n)).toBe(0);
  });
  it('epoch sizes and createdBefore', () => {
    expect(M.epochSize(0)).toBe(8n);
    expect(M.epochSize(6)).toBe(512n);
    expect(M.createdBefore(7)).toBe(1016n); // the gate: end of epoch 6
    expect(M.createdBefore(10)).toBe(8184n);
  });
  it('prices per SPEC 10', () => {
    const p0 = 69_000_000_000_000n;
    expect(M.priceOf(1n, p0)).toBe(p0);
    expect(M.priceOf(9n, p0)).toBe(160_000_000_000_000n); // 0.00016
    expect(M.priceOf(25n, p0)).toBe(480_000_000_000_000n); // 0.00048
    expect(M.priceOf(57n, p0)).toBe(1_120_000_000_000_000n); // 0.00112
    expect(M.priceOf(8185n, p0)).toBe(163_680_000_000_000_000n); // 0.16368
    expect(M.priceOf(16377n, p0)).toBe(327_520_000_000_000_000n); // 0.32752
  });
  it('total paid by minters to the gate is 6.828072 ETH (SPEC 15.3)', () => {
    let s = 0n;
    for (let id = 1n; id <= 1016n; id++) s += M.priceOf(id, 69_000_000_000_000n);
    expect(s).toBe(6_828_072_000_000_000_000n);
  });
  it('epochProgress', () => {
    expect(M.epochProgress(0n)).toMatchObject({ epoch: 0, mintedInEpoch: 0n, left: 8n });
    expect(M.epochProgress(8n)).toMatchObject({ epoch: 1, mintedInEpoch: 0n, left: 16n, firstId: 9n, lastId: 24n });
    expect(M.epochProgress(1015n)).toMatchObject({ epoch: 6, left: 1n });
  });
  it('agrees with the miner library', () => {
    for (let id = 1; id < 70000; id += 37) expect(M.epochOf(BigInt(id))).toBe(P.epochOf(id));
  });
});

describe('SPEC 9: controller tables', () => {
  const s0 = { storedLevel: 20640, lastMintTime: 0, startBits: 54 };
  it('launch table (START 54, LAUNCH 86)', () => {
    expect(M.currentLevel(s0, 0, 0)).toBe(20640);
    expect(M.requiredBits(s0, 0, 0)).toBe(86);
    expect(M.currentLevel(s0, 0, 600)).toBe(20040);
    expect(M.requiredBits(s0, 0, 600)).toBe(84);
    expect(M.currentLevel(s0, 0, 960)).toBe(19680);
    expect(M.levelAccepted(81, 19680)).toBe(false);
    expect(M.levelAccepted(82, 19680)).toBe(true);
    const s1 = { storedLevel: 19740, lastMintTime: 960, startBits: 54 };
    expect(M.currentLevel(s1, 0, 972)).toBe(19728);
    expect(M.requiredBits(s1, 0, 972)).toBe(83);
    const s2 = { storedLevel: 19716, lastMintTime: 1224, startBits: 54 };
    expect(M.currentLevel(s2, 0, 10224)).toBe(12960);
    expect(M.requiredBits(s2, 0, 10224)).toBe(54);
  });
  it('relief table (epoch 3, floor 60 bits)', () => {
    const s = { storedLevel: 14437, lastMintTime: 0, startBits: 54 };
    const rows: [number, number, number][] = [
      [12, 14425, 61], [3600, 14400, 60], [3601, 14399, 60], [3840, 14160, 59], [3841, 14159, 59], [4080, 13920, 58], [50000, 13920, 58],
    ];
    for (const [t, lvl, req] of rows) {
      expect(M.currentLevel(s, 3, t)).toBe(lvl);
      expect(M.requiredBits(s, 3, t)).toBe(req);
    }
    const after = { storedLevel: 14219, lastMintTime: 3841, startBits: 54 };
    expect(M.currentLevel(after, 3, 3853)).toBe(14400);
  });
  it('a time before lastMintTime counts as zero elapsed', () => {
    expect(M.currentLevel({ storedLevel: 13020, lastMintTime: 100, startBits: 54 }, 0, 50)).toBe(13020);
  });
  it('acceptedAt and nextDropIn', () => {
    const s = { storedLevel: 13020, lastMintTime: 0, startBits: 54 }; // 54.25 bits
    expect(M.acceptedAt(55, s, 0, 0)).toBe(0);
    expect(M.acceptedAt(54, s, 0, 0)).toBe(60);
    expect(M.nextDropIn(s, 0, 0)).toBe(60);
    expect(M.acceptedAt(53, s, 0, 0)).toBe(Infinity); // below START_BITS
    // agrees with the miner
    for (let t = 0; t < 9000; t += 97) expect(M.acceptedAt(60, { storedLevel: 15000, lastMintTime: 0, startBits: 54 }, 2, t)).toBe(P.acceptedAt(60, { storedLevel: 15000, lastMintTime: 0, startBits: 54 }, 2, t));
  });
  it('agrees with the miner on random states', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let i = 0; i < 2000; i++) {
      const s = { storedLevel: Math.floor(12960 + rnd() * 9000), lastMintTime: 1_000_000, startBits: 54 };
      const e = Math.floor(rnd() * 12);
      const t = 1_000_000 + Math.floor(rnd() * 20000);
      expect(M.currentLevel(s, e, t)).toBe(P.currentLevel(s, e, t));
      expect(M.requiredBits(s, e, t)).toBe(P.requiredBits(s, e, t));
    }
  });
  it('returns 257 above the table', () => {
    expect(M.bitsFromUnits(240 * 256 + 1)).toBe(257);
  });
});

describe('SPEC 12: burn reward check values', () => {
  const pq = (x: bigint) => Number(x) / 1e18;
  it('matches the SPEC', () => {
    expect(M.burnRewardAt(1n, 9n)).toBe(1000n * E18);
    expect(pq(M.burnRewardAt(1n, 10n))).toBeCloseTo(966.6666666, 5);
    expect(pq(M.burnRewardAt(1n, 16n))).toBeCloseTo(766.6666666, 5);
    expect(M.burnRewardAt(1n, 24n)).toBe(500n * E18);
    expect(M.burnRewardAt(1n, 25n)).toBe(500n * E18);
    expect(pq(M.burnRewardAt(1n, 26n))).toBeCloseTo(491.935, 3);
    expect(M.burnRewardAt(1n, 56n)).toBe(250n * E18);
    expect(pq(M.burnRewardAt(8185n, 24568n))).toBeCloseTo(750.015, 3);
    expect(pq(M.burnRewardAt(1n, 9796n))).toBeCloseTo(1.761, 3);
  });
  it('is 1000 in the own epoch and 0 for ids not minted yet', () => {
    expect(M.burnRewardAt(5n, 5n)).toBe(1000n * E18);
    expect(M.burnRewardAt(30n, 10n)).toBe(0n);
  });
});

describe('SPEC 15: fee decay, cap, pool maths', () => {
  it('fee check values', () => {
    const since = 1000;
    const got = [0, 1, 12, 15, 24, 30, 36, 45, 48, 59, 60, 600].map((d) => M.feeAt(since + d, since));
    expect(got).toEqual([5000, 4925, 4100, 3875, 3200, 2750, 2300, 1625, 1400, 575, 500, 500]);
    expect(M.feeAt(5, 0)).toBe(500);
  });
  it('chain time follows the block, not the visitor\'s clock', () => {
    const block = 1_800_000_000; // timestamp of the newest block read
    for (const skew of [-86_400, -50, -1, 0, 1, 50, 86_400]) {
      const observed = block + 3 + skew; // local clock when the block was read
      expect(M.chainTime(block, observed, observed)).toBe(block);
      expect(M.chainTime(block, observed, observed + 10)).toBe(block + 10);
      expect(M.chainTime(block, observed, observed + 0.9)).toBe(block);
    }
    // clamped: never before the block, never more than MAX_PROJECTION after it
    expect(M.chainTime(block, 500, 400)).toBe(block);
    expect(M.chainTime(block, 500, 500 + 10 * M.MAX_PROJECTION)).toBe(block + M.MAX_PROJECTION);
    expect(M.chainTime(block, Number.NaN, 500)).toBe(block);
    // no block yet: the local clock
    expect(M.chainTime(null, 0, 1234.7)).toBe(1234);
  });
  it('launch fee display: E2E defect D-7 (clock 50 s slow, 10 s after the opening)', () => {
    const since = 1_800_000_000;
    const block = since + 10; // the newest block is 10 s after the opening
    const localAtRead = block - 50; // the visitor's clock is 50 s slow
    // the old rule trusted the local clock: before the opening, 50 %
    expect(M.feeAt(localAtRead, since)).toBe(5000);
    // chain time: what the hook charges in that block, and 3 s later
    expect(M.feeAt(M.chainTime(block, localAtRead, localAtRead), since)).toBe(M.feeAt(block, since));
    expect(M.feeAt(block, since)).toBe(4250);
    expect(M.feeAt(M.chainTime(block, localAtRead, localAtRead + 3), since)).toBe(4025);
    // the same with a clock 50 s fast, and the end of the window
    expect(M.feeAt(M.chainTime(block, block + 50, block + 50), since)).toBe(4250);
    expect(M.feeAt(M.chainTime(block, localAtRead, localAtRead + 50), since)).toBe(500);
  });
  it('INIT_SQRT_PRICE_X96 gives the launch price back', () => {
    const sqrt = 0x1bf36ae31d6e461e24ca4ec9691n;
    const w = M.weiPerToken(sqrt);
    expect(w >= 4_999_999_999_999n && w <= 5_000_000_000_001n).toBe(true);
    expect(M.launchTokens(1_536_606_000_000_000_000n, 5_000_000_000_000n)).toBe(307_321_200_000_000_000_000_000n);
  });
  it('cap is 1/125 of the ETH depth, at least 1 wei, 0 without a pool', () => {
    const sqrt = 0x1bf36ae31d6e461e24ca4ec9691n;
    const liq = 10n ** 21n;
    const depth = M.poolDepth(liq, sqrt).eth;
    expect(M.capAt(liq, sqrt)).toBe((liq * M.Q96) / sqrt / 125n);
    expect(M.capAt(liq, sqrt) * 125n <= depth).toBe(true);
    expect(M.capAt(0n, sqrt)).toBe(0n);
    expect(M.capAt(1n, 1n << 160n)).toBe(1n);
  });
});

describe('gas policy (SPEC 18.4, 20.1)', () => {
  it('adds headroom to the node estimate', () => {
    expect(M.mintGasLimit(866_000n)).toBe(1_299_000n);
  });
  it('adds nothing near the gate (the pool opens only through openPool())', () => {
    expect(M.mintGasLimit(245_000n)).toBe(367_500n);
  });
  it('never exceeds the per-transaction cap', () => {
    expect(M.mintGasLimit(16_000_000n)).toBe(M.TX_GAS_CAP);
  });
});

describe('work model', () => {
  it('matches the miner', () => {
    for (const b of [40, 54, 64, 86]) expect(M.expectedOps(b)).toBeCloseTo(P.expectedOps(b), 3);
    expect(M.limbsFor(54)).toBe(2);
    expect(M.limbsFor(64)).toBe(2);
    expect(M.limbsFor(65)).toBe(3);
  });
});

describe('before and around MINT_START', () => {
  it('levelOptions: from the floor up to the required level, thinned, plus a few above', () => {
    // steady state (required = floor): the old choice, required .. required + 6
    expect(M.levelOptions(54, 54)).toEqual([54, 55, 56, 57, 58, 59, 60]);
    // one above the floor
    expect(M.levelOptions(56, 54)).toEqual([54, 55, 56, 57, 58, 59, 60, 61, 62]);
    // launch: 86 required, floor 54; at most 8 below, both ends present, only 2 above
    const launch = M.levelOptions(86, 54);
    expect(launch[0]).toBe(54);
    expect(launch).toContain(86);
    expect(launch.filter((b) => b < 86).length).toBeLessThanOrEqual(8);
    expect(launch.at(-1)).toBe(88);
    expect([...launch].sort((a, b) => a - b)).toEqual(launch);
    // a floor above the required level cannot happen; the function still answers sanely
    expect(M.levelOptions(54, 60)[0]).toBe(54);
  });
  it('soonestLevel: the lock that is ready first, waiting for the level and solving in parallel', () => {
    const wait = (b: number) => Math.max(0, (86 - b) * 240); // level falls one bit per 240 s from 86
    expect(M.soonestLevel([], wait, null)).toBeNull();
    expect(M.soonestLevel([86, 54, 70], wait, null)).toBe(54); // no speed known: the smallest lock
    // a device that needs 1 s at 54 bits and doubles every 2 bits... the best is where both times meet
    const solve = (b: number) => 2 ** ((b - 54) / 2);
    const best = M.soonestLevel([54, 58, 62, 66, 70, 74, 78, 82, 86], wait, solve)!;
    expect(best).toBe(74); // wait 2,880 s, solve 1,024 s; 78 would be 1,920 s wait but 4,096 s solve
    expect(Math.max(wait(best), solve(best))).toBeLessThan(Math.max(wait(54), solve(54)));
    // a very slow device: the floor
    expect(M.soonestLevel([54, 58, 62], wait, (b) => 1e6 * 2 ** (b - 54))).toBe(54);
    // ties go to the smaller lock
    expect(M.soonestLevel([60, 56], () => 0, () => 5)).toBe(56);
  });
  it('mintOpenOnChain: only when the newest block is at or after MINT_START', () => {
    expect(M.mintOpenOnChain(999, 1000)).toBe(false);
    expect(M.mintOpenOnChain(1000, 1000)).toBe(true);
    expect(M.mintOpenOnChain(1001, 1000)).toBe(true);
  });
});


describe('mintingBusy', () => {
  const s = { storedLevel: 18000, lastMintTime: 1_000_000, startBits: 54 };
  it('is true right after a mint and false once the window has passed', () => {
    expect(M.mintingBusy(s, 1_000_000)).toBe(true);
    expect(M.mintingBusy(s, 1_000_000 + M.BUSY_WINDOW - 1)).toBe(true);
    expect(M.mintingBusy(s, 1_000_000 + M.BUSY_WINDOW)).toBe(false);
  });
  it('is false before any mint and for a clock behind the last mint', () => {
    expect(M.mintingBusy({ ...s, lastMintTime: 0 }, 1_000_000)).toBe(false);
    expect(M.mintingBusy(s, 999_999)).toBe(false);
  });
});
