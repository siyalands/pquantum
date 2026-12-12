// Static checks on every transaction the site asks a wallet to sign. The target address and chain id may only come
// from the bundled deployment manifest; only the functions the site offers may be called; only mint carries ETH, and
// its value must equal the price formula for the next id; the gas limit is capped. A compromised or lying RPC can
// change what the page *shows*, but cannot make it build a transaction outside these rules.

import { TX_GAS_CAP, priceOf } from './math';

export interface GuardDeployment {
  chainId: number;
  collection: string;
  hook: string;
  priceEpoch0: bigint;
}
export interface GuardRequest {
  chainId: number;
  address: string;
  functionName: string;
  value?: bigint;
  gas?: bigint;
  args?: readonly unknown[];
}

/**
 * Functions the site may send, per contract. Withdraw names cover the pull-payment ledger (ABI-detected);
 * withdrawOwedTo is the only one that names a receiver, and the guard checks that argument.
 */
export const ALLOWED_FUNCTIONS = {
  collection: ['mint', 'reveal', 'revealMany', 'claim', 'claimMany', 'burn', 'withdraw', 'withdrawOwed', 'withdrawOwedTo', 'withdrawCredit', 'withdrawCredited', 'withdrawPayments'],
  // openPool and the hook's three maintenance calls (admin page). All four are permissionless on-chain, take no
  // argument and no ETH, and pay nothing to the caller: withdrawProject sends to the immutable PROJECT address.
  hook: ['openPool', 'withdrawProject', 'buyback', 'unwrapRoyalties'],
} as const;

export class TxGuardError extends Error {}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function guardTx(req: GuardRequest, deployments: GuardDeployment[], o: { totalMinted?: bigint; targetOnly?: boolean } = {}): void {
  const d = deployments.find((x) => x.chainId === req.chainId);
  if (!d) throw new TxGuardError(`Refusing to send: chain ${req.chainId} is not a PQuantum deployment.`);
  if (!/^0x[0-9a-fA-F]{40}$/.test(req.address)) throw new TxGuardError('Refusing to send: malformed target address.');
  const which = eq(req.address, d.collection) ? 'collection' : eq(req.address, d.hook) ? 'hook' : null;
  if (!which) throw new TxGuardError('Refusing to send: the target is not a PQuantum contract from the deployment manifest.');
  if (!(ALLOWED_FUNCTIONS[which] as readonly string[]).includes(req.functionName)) throw new TxGuardError(`Refusing to send: ${req.functionName} is not an action this site offers.`);
  if (/^withdraw.*To$/.test(req.functionName)) {
    const args = req.args ?? [];
    const to = args[0];
    if (args.length !== 1 || typeof to !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(to) || /^0x0{40}$/.test(to)) throw new TxGuardError('Refusing to send: the receiving address is not a valid address.');
    if (eq(to, d.collection) || eq(to, d.hook)) throw new TxGuardError('Refusing to send: the receiver is a PQuantum contract.');
  }
  if (which === 'hook' && (req.args?.length ?? 0) !== 0) throw new TxGuardError('Refusing to send: this call takes no argument.');
  if (o.targetOnly) return;
  const value = req.value ?? 0n;
  if (value < 0n) throw new TxGuardError('Refusing to send: negative value.');
  if (req.functionName === 'mint') {
    if (o.totalMinted === undefined) throw new TxGuardError('Refusing to send: the mint price was not checked.');
    const expected = priceOf(o.totalMinted + 1n, d.priceEpoch0);
    if (value !== expected) throw new TxGuardError('Refusing to send: the price read from the RPC does not match the price formula. Try again; if it persists the RPC is wrong.');
  } else if (value !== 0n) throw new TxGuardError('Refusing to send: only a mint carries ETH.');
  if (req.gas !== undefined && (req.gas <= 0n || req.gas > TX_GAS_CAP)) throw new TxGuardError('Refusing to send: gas limit out of range.');
}
