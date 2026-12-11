// Feature detection for the collection's planned pull-payment ledger (rent that could not be paid to an owner is
// credited and withdrawn later). The exact names arrive with the next contracts round; the site looks for them in the
// ABI so nothing else needs to change: a view `(address) -> uint256` whose name mentions credit/owed/payments, and a
// no-argument withdraw function that the transaction guard allows.

import { ALLOWED_FUNCTIONS } from './txGuard';

interface AbiItem { type?: string; name?: string; stateMutability?: string; inputs?: { type: string }[]; outputs?: { type: string }[] }

export function findCreditApi(abi: readonly unknown[]): { view: string; withdraw: string } | null {
  const fns = (abi as AbiItem[]).filter((x) => x?.type === 'function' && typeof x.name === 'string');
  const view = fns.find(
    (f) => (f.stateMutability === 'view' || f.stateMutability === 'pure') && f.inputs?.length === 1 && f.inputs[0].type === 'address' && f.outputs?.length === 1 && f.outputs[0].type === 'uint256' && /credit|owed|payments/i.test(f.name!),
  );
  const withdraw = fns.find((f) => (f.stateMutability === 'nonpayable') && (f.inputs?.length ?? 0) === 0 && (ALLOWED_FUNCTIONS.collection as readonly string[]).includes(f.name!) && /^withdraw/i.test(f.name!));
  return view && withdraw ? { view: view.name!, withdraw: withdraw.name! } : null;
}
