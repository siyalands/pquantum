// What a finished transaction did, read from its receipt, and how a failure is labelled.

import { parseEventLogs, type Abi, type Log } from 'viem';

/** The word in front of a failure message: only a transaction that never left the wallet is "Not sent." */
export function failureLabel(s: { hash?: string; reverted?: boolean }): string {
  if (s.reverted) return 'Reverted.';
  return s.hash ? 'Sent, but not confirmed.' : 'Not sent.';
}

/**
 * Rent that a claim or burn could not deliver and credited instead (SPEC 11.6: RentDeferred), summed over the
 * receipt. Only logs of the collection itself count.
 */
export function creditedRent(logs: readonly Log[], collection: string, abi: Abi): bigint {
  const own = logs.filter((l) => l.address.toLowerCase() === collection.toLowerCase());
  let total = 0n;
  try {
    for (const l of parseEventLogs({ abi, logs: own as Log[], eventName: 'RentDeferred' })) {
      const amount = (l as unknown as { args?: { amount?: bigint } }).args?.amount;
      if (typeof amount === 'bigint') total += amount;
    }
  } catch {
    return 0n; // an ABI without the event: nothing can have been credited
  }
  return total;
}

/**
 * The block a transaction is simulated and estimated on. `pending` runs the call with the number of the block
 * after the newest one (checked on every endpoint in config/rpc-endpoints.json), which is where it will land.
 */
export function simulationBlock(asNextBlock?: boolean): { blockTag?: 'pending' } {
  return asNextBlock ? { blockTag: 'pending' } : {};
}
