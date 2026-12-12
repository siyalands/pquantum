// Feature detection for the collection's pull-payment ledger (rent that could not be paid to an owner is credited
// and withdrawn later; SPEC 11.6). The site looks for it in the ABI: a view `(address) -> uint256` whose name
// mentions credit/owed/payments, a no-argument withdraw function that the transaction guard allows, and, when the
// contract has one, the variant that sends the credit to another address. The account that was credited is by
// definition one that refused ETH, so the plain withdraw usually fails for it; the "to" variant is its way out.

import { isAddress } from 'viem';
import { ALLOWED_FUNCTIONS } from './txGuard';

interface AbiItem { type?: string; name?: string; stateMutability?: string; inputs?: { type: string }[]; outputs?: { type: string }[] }

export function findCreditApi(abi: readonly unknown[]): { view: string; withdraw: string; withdrawTo?: string } | null {
  const fns = (abi as AbiItem[]).filter((x) => x?.type === 'function' && typeof x.name === 'string');
  const view = fns.find(
    (f) => (f.stateMutability === 'view' || f.stateMutability === 'pure') && f.inputs?.length === 1 && f.inputs[0].type === 'address' && f.outputs?.length === 1 && f.outputs[0].type === 'uint256' && /credit|owed|payments/i.test(f.name!),
  );
  const withdraw = fns.find((f) => (f.stateMutability === 'nonpayable') && (f.inputs?.length ?? 0) === 0 && (ALLOWED_FUNCTIONS.collection as readonly string[]).includes(f.name!) && /^withdraw/i.test(f.name!));
  if (!view || !withdraw) return null;
  const to = fns.find((f) => f.stateMutability === 'nonpayable' && f.inputs?.length === 1 && f.inputs[0].type === 'address' && (ALLOWED_FUNCTIONS.collection as readonly string[]).includes(f.name!) && /^withdraw.*To$/.test(f.name!));
  return to ? { view: view.name!, withdraw: withdraw.name!, withdrawTo: to.name! } : { view: view.name!, withdraw: withdraw.name! };
}

/** Why `input` cannot receive a credit withdrawal, or null when it can. `contracts` are the project's own addresses. */
export function recipientProblem(input: string, account: string, contracts: readonly string[]): string | null {
  const a = input.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return 'Enter a full address: 0x followed by 40 hex characters.';
  if (!isAddress(a)) return 'The capital letters of this address do not match its checksum: one character is wrong. Paste it again.';
  if (/^0x0{40}$/.test(a)) return 'The zero address cannot receive ETH.';
  if (a.toLowerCase() === account.toLowerCase()) return 'This is the connected account; use the button above for it.';
  if (contracts.some((c) => c.toLowerCase() === a.toLowerCase())) return 'This is a PQuantum contract, not a wallet.';
  return null;
}
