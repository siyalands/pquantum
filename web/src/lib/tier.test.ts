import { describe, expect, it } from 'vitest';
import { TIER_NAMES, tierOfSeed } from './tier';

describe('tierOfSeed', () => {
  it('matches the Renderer for a seed read from mainnet (NFT 7 is Phosphor)', () => {
    expect(TIER_NAMES[tierOfSeed('0x07229cac922ab9b6a02b17ee8fee2d6545d46fe811b9371c2995f2dad85dc0ab')]).toBe('Phosphor');
  });
  it('uses only the first two bytes and covers every tier', () => {
    const seen = new Set<number>();
    for (let hi = 0; hi < 65536; hi += 7) seen.add(tierOfSeed(BigInt(hi) << 240n));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(tierOfSeed((0x0722n << 240n) | 0xffffn)).toBe(tierOfSeed(0x0722n << 240n));
  });
  it('gives each tier its share of the 65,536 draws', () => {
    const n = [0, 0, 0, 0, 0, 0];
    for (let hi = 0; hi < 65536; hi++) n[tierOfSeed(BigInt(hi) << 240n)]++;
    expect(n).toEqual([30147, 17695, 9830, 5243, 2294, 327]);
  });
});
