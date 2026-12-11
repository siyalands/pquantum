// Every transaction the site sends goes through runTx: switch network if needed, simulate with eth_call from the
// sender, estimate gas on the node and add headroom (never a hard-coded limit), send, wait for the receipt.

import { useCallback, useState } from 'react';
import { useConfig, useConnection } from 'wagmi';
import { getPublicClient, switchChain, waitForTransactionReceipt, writeContract } from 'wagmi/actions';
import type { Abi, Address, Hash } from 'viem';
import { explainError } from '../lib/errors';
import { withHeadroom } from '../lib/math';

export type TxPhase = 'idle' | 'checking' | 'wallet' | 'pending' | 'success' | 'error';
export interface TxState { phase: TxPhase; hash?: Hash; error?: string; note?: string }

export interface TxRequest {
  chainId: number;
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
  /** Turns the node's estimate into the gas limit; default +25 %. */
  gasPolicy?: (estimate: bigint) => { gas: bigint; note?: string };
  /** Extra checks right before sending; throw an Error with a plain message to stop. */
  preflight?: () => Promise<void>;
}

export function useTx() {
  const config = useConfig();
  const { address, chainId: walletChain } = useConnection();
  const [state, setState] = useState<TxState>({ phase: 'idle' });

  const run = useCallback(
    async (req: TxRequest): Promise<{ ok: boolean; hash?: Hash }> => {
      if (!address) {
        setState({ phase: 'error', error: 'Connect a wallet first.' });
        return { ok: false };
      }
      try {
        setState({ phase: 'checking' });
        if (walletChain !== req.chainId) await switchChain(config, { chainId: req.chainId });
        if (req.preflight) await req.preflight();
        const pc = getPublicClient(config, { chainId: req.chainId });
        if (!pc) throw new Error('No RPC client for this network.');
        const call = { address: req.address, abi: req.abi, functionName: req.functionName, args: req.args ?? [], value: req.value, account: address } as const;
        await pc.simulateContract(call as Parameters<typeof pc.simulateContract>[0]);
        const estimate = await pc.estimateContractGas(call as Parameters<typeof pc.estimateContractGas>[0]);
        const { gas, note } = req.gasPolicy ? req.gasPolicy(estimate) : { gas: withHeadroom(estimate), note: undefined };
        setState({ phase: 'wallet', note });
        const hash = await writeContract(config, {
          chainId: req.chainId,
          address: req.address,
          abi: req.abi,
          functionName: req.functionName,
          args: req.args ?? [],
          value: req.value,
          gas,
          account: address,
        } as Parameters<typeof writeContract>[1]);
        setState({ phase: 'pending', hash, note });
        const receipt = await waitForTransactionReceipt(config, { chainId: req.chainId, hash, timeout: 10 * 60_000 });
        if (receipt.status !== 'success') {
          setState({ phase: 'error', hash, error: 'The transaction was included but reverted. Nothing changed except the gas spent.' });
          return { ok: false, hash };
        }
        setState({ phase: 'success', hash, note });
        return { ok: true, hash };
      } catch (e) {
        setState((s) => ({ phase: 'error', hash: s.hash, error: explainError(e) }));
        return { ok: false };
      }
    },
    [address, walletChain, config],
  );

  const reset = useCallback(() => setState({ phase: 'idle' }), []);
  return { state, run, reset, busy: state.phase === 'checking' || state.phase === 'wallet' || state.phase === 'pending' };
}
