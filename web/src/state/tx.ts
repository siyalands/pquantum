// Every transaction the site sends goes through useTx().run:
//   1. guard (lib/txGuard.ts): chain and target from the bundled manifest, allowed function, value rules, gas cap;
//   2. switch the wallet's network if needed;
//   3. read-only preflight (fresh chain values), eth_call simulation from the sender, gas estimate + headroom;
//   4. show what will be signed (target, network, function, arguments, value, calldata) on the page;
//   5. ask the wallet for the chain id once more, immediately before sending, and refuse on a mismatch;
//   6. send through the wallet (eth_sendTransaction only: no eth_sign, personal_sign, typed data or approvals);
//   7. wait for the receipt.
// The button that started it shows "Checking…" in the same frame (state is set synchronously).

import { useCallback, useState } from 'react';
import { useConfig, useConnection } from 'wagmi';
import { getConnection, getPublicClient, switchChain, writeContract } from 'wagmi/actions';
import { encodeFunctionData, formatEther, type Abi, type Address, type Hash, type Hex } from 'viem';
import { explainError } from '../lib/errors';
import { withHeadroom } from '../lib/math';
import { guardTx } from '../lib/txGuard';
import { DEPLOYMENTS } from '../config/deployments';

export type TxPhase = 'idle' | 'checking' | 'wallet' | 'pending' | 'success' | 'error';
export interface TxPreview {
  to: Address;
  contract: string;
  network: string;
  chainId: number;
  call: string;
  value: string;
  data: Hex;
  gas: string;
}
export interface TxState { phase: TxPhase; hash?: Hash; error?: string; note?: string; preview?: TxPreview }

export interface TxRequest {
  chainId: number;
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
  /** Turns the node's estimate into the gas limit; default +25 %. */
  gasPolicy?: (estimate: bigint) => { gas: bigint; note?: string };
  /** Extra checks right before sending; throw an Error with a plain message to stop. May return the totalMinted read for the mint guard. */
  preflight?: () => Promise<{ totalMinted?: bigint } | void>;
}

const GUARD_DEPLOYMENTS = DEPLOYMENTS.map((d) => ({ chainId: d.chainId, collection: d.collection.address, hook: d.hook.address, priceEpoch0: d.priceEpoch0 }));

function argText(a: unknown): string {
  if (typeof a === 'bigint') return a.toString();
  if (Array.isArray(a)) return `[${a.map(argText).join(', ')}]`;
  return String(a);
}

export function useTx() {
  const config = useConfig();
  const { address } = useConnection();
  const [state, setState] = useState<TxState>({ phase: 'idle' });

  const run = useCallback(
    async (req: TxRequest): Promise<{ ok: boolean; hash?: Hash }> => {
      if (!address) {
        setState({ phase: 'error', error: 'Connect a wallet first.' });
        return { ok: false };
      }
      setState({ phase: 'checking' });
      let hash: Hash | undefined;
      try {
        guardTx({ chainId: req.chainId, address: req.address, functionName: req.functionName }, GUARD_DEPLOYMENTS, { targetOnly: true });
        if (getConnection(config).chainId !== req.chainId) await switchChain(config, { chainId: req.chainId });
        const pre = (await req.preflight?.()) || {};
        const value = req.value ?? 0n;
        const pc = getPublicClient(config, { chainId: req.chainId });
        if (!pc) throw new Error('No RPC client for this network.');
        const call = { address: req.address, abi: req.abi, functionName: req.functionName, args: req.args ?? [], value, account: address } as const;
        await pc.simulateContract(call as unknown as Parameters<typeof pc.simulateContract>[0]);
        const estimate = await pc.estimateContractGas(call as unknown as Parameters<typeof pc.estimateContractGas>[0]);
        const { gas, note } = req.gasPolicy ? req.gasPolicy(estimate) : { gas: withHeadroom(estimate), note: undefined };
        guardTx({ chainId: req.chainId, address: req.address, functionName: req.functionName, value, gas }, GUARD_DEPLOYMENTS, { totalMinted: pre.totalMinted });
        const d = DEPLOYMENTS.find((x) => x.chainId === req.chainId)!;
        const data = encodeFunctionData({ abi: req.abi, functionName: req.functionName, args: req.args ?? [] } as Parameters<typeof encodeFunctionData>[0]);
        const preview: TxPreview = {
          to: req.address,
          contract: req.address.toLowerCase() === d.collection.address.toLowerCase() ? 'PQuantum collection' : 'PQuantum hook',
          network: d.network.name,
          chainId: req.chainId,
          call: `${req.functionName}(${(req.args ?? []).map(argText).join(', ')})`,
          value: `${formatEther(value)} ETH`,
          data,
          gas: gas.toString(),
        };
        setState({ phase: 'wallet', note, preview });
        // Let the preview paint before the wallet opens, so the page shows what is being signed.
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        // Immediately before sending: ask the wallet itself which chain it is on.
        const conn = getConnection(config);
        const walletChain = conn.connector ? await conn.connector.getChainId() : undefined;
        if (walletChain !== req.chainId) throw new Error(`Your wallet is on chain ${walletChain ?? 'unknown'}, not ${d.network.name}. Nothing was sent.`);
        if (conn.address?.toLowerCase() !== address.toLowerCase()) throw new Error('The wallet account changed. Nothing was sent.');
        hash = await writeContract(config, {
          chainId: req.chainId,
          address: req.address,
          abi: req.abi,
          functionName: req.functionName,
          args: req.args ?? [],
          value,
          gas,
          account: address,
        } as unknown as Parameters<typeof writeContract>[1]);
        setState({ phase: 'pending', hash, note, preview });
        const receipt = await pc.waitForTransactionReceipt({ hash, pollingInterval: 3_000, timeout: 10 * 60_000 });
        if (receipt.status !== 'success') {
          setState({ phase: 'error', hash, error: 'The transaction was included but reverted. Nothing changed except the gas spent.' });
          return { ok: false, hash };
        }
        setState({ phase: 'success', hash, note });
        return { ok: true, hash };
      } catch (e) {
        setState({ phase: 'error', hash, error: explainError(e) });
        return { ok: false, hash };
      }
    },
    [address, config],
  );

  const reset = useCallback(() => setState({ phase: 'idle' }), []);
  return { state, run, reset, busy: state.phase === 'checking' || state.phase === 'wallet' || state.phase === 'pending' };
}
