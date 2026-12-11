import { describe, expect, it } from 'vitest';
import { checkTrial, SEED_BYTES, Trial, trialParams } from './trial';

const seed = Uint8Array.from({ length: SEED_BYTES }, (_, i) => (i * 37 + 11) & 0xff);

describe('trial lock', () => {
  it('derives fixed parameters from a fixed seed', () => {
    const hex = (b: Uint8Array) => '0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    expect(trialParams(seed, 40)).toEqual({ chainId: 0, collection: hex(seed.subarray(0, 20)), miner: hex(seed.subarray(20)), level: 40, serial: 0 });
    expect(trialParams(seed, 40).collection.slice(0, 10)).toBe('0x0b30557a');
    const a = trialParams(seed, 40);
    expect(a.collection).toMatch(/^0x[0-9a-f]{40}$/);
    expect(a.miner).toMatch(/^0x[0-9a-f]{40}$/);
    expect(a.collection).not.toBe(a.miner);
    expect(trialParams(seed)).toMatchObject({ level: 56, chainId: 0, serial: 0 });
    expect(() => trialParams(new Uint8Array(8))).toThrow();
  });

  it('solves a real 40-bit lock from a fixed seed and the result passes the independent check', async () => {
    const events: string[] = [];
    const t = new Trial(seed, { level: 40, threads: 2, onEvent: (e) => events.push(e.kind) });
    const r = await t.run();
    expect(r.bits).toBe(40);
    expect(r.p.toString(2).length).toBe(40);
    expect(r.ops).toBeGreaterThan(0);
    expect(r.activeMs).toBeGreaterThan(0);
    // the same answer is accepted again, and a wrong k is rejected
    expect(() => checkTrial(t.params, r.counter, r.n, r.k)).not.toThrow();
    expect(() => checkTrial(t.params, r.counter, r.n, r.k + 1n)).toThrow(/check failed/);
    // deterministic derivation: the same seed gives the same curve and the same P
    const again = await new Trial(seed, { level: 40, threads: 2 }).run();
    expect([again.counter, again.n, again.px, again.py]).toEqual([r.counter, r.n, r.px, r.py]);
    expect(again.k).toBe(r.k); // k < n is unique for a prime-order group
  }, 60_000);

  it('cancel stops a run and rejects', async () => {
    const t = new Trial(seed, { level: 64, threads: 1 });
    const p = t.run();
    setTimeout(() => t.cancel(), 50);
    await expect(p).rejects.toThrow(/cancelled/);
  }, 20_000);
});
