// What the site knows about each chain besides the deployment manifest: public RPC endpoints (tried in order,
// with fallback), the block explorer, and Uniswap v4 periphery addresses used for read-only pool data.
//
// RPC endpoints can be overridden without a rebuild in the footer ("RPC settings", stored in localStorage) and at
// build time with VITE_RPC_URLS_<chainId>="https://a,https://b".
//
// Uniswap addresses: read from developers.uniswap.org/contracts/v4/deployments on 2026-12-11. PoolManager and WETH
// also appear in the deployment manifest and SPEC 27.6.

import type { Address, Chain } from 'viem';
import { mainnet, sepolia } from 'viem/chains';

export interface NetworkMeta {
  chain: Chain;
  name: string;
  testnet: boolean;
  defaultRpcs: string[];
  explorer: string;
  uniswap: { poolManager: Address; stateView: Address; universalRouter: Address };
}

export const NETWORKS: Record<number, NetworkMeta> = {
  1: {
    chain: mainnet,
    name: 'Ethereum',
    testnet: false,
    defaultRpcs: ['https://ethereum-rpc.publicnode.com', 'https://1rpc.io/eth', 'https://mainnet.gateway.tenderly.co'],
    explorer: 'https://etherscan.io',
    uniswap: {
      poolManager: '0x000000000004444c5dc75cB358380D2e3dE08A90',
      stateView: '0x7ffe42c4a5deea5b0fec41c94c136cf115597227',
      universalRouter: '0x66a9893cc07d91d95644aedd05d03f95e1dba8af',
    },
  },
  11155111: {
    chain: sepolia,
    name: 'Sepolia',
    testnet: true,
    defaultRpcs: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.gateway.tenderly.co', 'https://1rpc.io/sepolia'],
    explorer: 'https://sepolia.etherscan.io',
    uniswap: {
      poolManager: '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543',
      stateView: '0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c',
      universalRouter: '0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b',
    },
  },
};

const STORAGE_KEY = (chainId: number) => `pq.rpc.${chainId}`;

/** RPC list in use: user setting, then build-time env, then the defaults. */
export function rpcUrls(chainId: number): string[] {
  const meta = NETWORKS[chainId];
  const fromUser = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY(chainId)) : null;
  const fromEnv = (import.meta.env as Record<string, string | undefined>)[`VITE_RPC_URLS_${chainId}`];
  const parse = (s?: string | null) => (s ?? '').split(/[\s,]+/).map((x) => x.trim()).filter((x) => /^https?:\/\//.test(x));
  const user = parse(fromUser);
  const env = parse(fromEnv);
  return [...new Set([...user, ...env, ...(meta?.defaultRpcs ?? [])])];
}

export function customRpc(chainId: number): string {
  return (typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY(chainId))) || '';
}
export function setCustomRpc(chainId: number, value: string) {
  if (value.trim()) localStorage.setItem(STORAGE_KEY(chainId), value.trim());
  else localStorage.removeItem(STORAGE_KEY(chainId));
}

export const txUrl = (n: NetworkMeta, hash: string) => `${n.explorer}/tx/${hash}`;
export const addressUrl = (n: NetworkMeta, a: string) => `${n.explorer}/address/${a}`;
export const blockUrl = (n: NetworkMeta, b: number | bigint) => `${n.explorer}/block/${b}`;
