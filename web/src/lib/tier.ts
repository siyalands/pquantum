// The tier of an NFT, derived from its seed exactly as the Renderer contract does (W_TIER, draw from seed bytes 0..1).
// Only a revealed seed that is not the fallback seed has a tier.

export const TIER_NAMES = ['Slate', 'Phosphor', 'Amber', 'Paper', 'Cobalt', 'Spectrum'] as const;
/** Upper bounds of the 16-bit draw, one per tier boundary (Renderer.W_TIER). */
const THRESHOLDS = [30147, 47842, 57672, 62915, 65209];

/** Tier index 0..5 for a 32-byte seed (hex string or bigint). */
export function tierOfSeed(seed: `0x${string}` | bigint): number {
  const s = typeof seed === 'bigint' ? seed : BigInt(seed);
  const draw = Number(((s >> 240n) * 40503n) & 0xffffn);
  let t = 0;
  for (const w of THRESHOLDS) if (draw >= w) t++;
  return t;
}
