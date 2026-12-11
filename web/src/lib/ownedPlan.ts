// Pure planning for "My NFTs" discovery (see state/owned.ts).

/** eth_call count for checking ownerOf of every minted id, MAX per call. */
export const ownerScanCost = (totalMinted: bigint, perCall = 100) => Number((totalMinted + BigInt(perCall) - 1n) / BigInt(perCall));
/** eth_getLogs count to cover [from, to] with ranges of `range` blocks. */
export const logScanCost = (from: number, to: number, range: number) => (to < from ? 0 : range > 0 ? Math.ceil((to - from + 1) / range) : Infinity);

/**
 * Logs (incremental, cached) when they are cheaper than reading every owner; the owner scan otherwise. The owner scan
 * is also the fallback whenever logs fail or disagree with balanceOf.
 */
export function chooseStrategy(o: { totalMinted: bigint; from: number; head: number; maxLogRange: number }): 'logs' | 'owners' {
  if (o.maxLogRange <= 0) return 'owners';
  return logScanCost(o.from, o.head, o.maxLogRange) < ownerScanCost(o.totalMinted) ? 'logs' : 'owners';
}

/** Splits [from, to] into chunks of at most `range` blocks. */
export function chunks(from: number, to: number, range: number): [number, number][] {
  const out: [number, number][] = [];
  if (range <= 0) return out;
  for (let a = from; a <= to; a += range) out.push([a, Math.min(to, a + range - 1)]);
  return out;
}

/** Distinct positive log ranges, largest first (each is tried only on endpoints that accept it). */
export const rangeLadder = (ranges: number[]) => [...new Set(ranges.filter((r) => r > 0))].sort((a, b) => b - a);
