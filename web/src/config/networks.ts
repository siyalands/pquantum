// What the site knows about each chain besides the deployment manifest: the block explorer, Uniswap v4 periphery
// addresses used for read-only pool data, and the public RPC endpoints (src/config/rpc-endpoints.json, verified by
// `npm run check:rpc`). This module is deliberately free of viem/wagmi so the first paint does not load them.
//
// Uniswap addresses: read from developers.uniswap.org/contracts/v4/deployments on 2026-12-11. PoolManager and WETH
// also appear in the deployment manifest and SPEC 27.6.

import endpoints from './rpc-endpoints.json';

type Address = `0x${string}`;

export interface RpcEndpoint {
  url: string;
  operator: string;
  /** Largest eth_getLogs block range the endpoint accepted when checked; 0 = never send logs to it. */
  logRange: number;
}

export interface NetworkMeta {
  chainId: number;
  /** Short name for labels ("Ethereum", "Sepolia"). */
  name: string;
  /** What a wallet user is asked to switch to ("Ethereum mainnet", "the Sepolia testnet"). */
  walletName: string;
  testnet: boolean;
  explorer: string;
  nativeCurrency: { name: string; symbol: string; decimals: 18 };
  uniswap: { poolManager: Address; stateView: Address; universalRouter: Address };
}

const MAINNET_META: NetworkMeta = {
    chainId: 1,
    name: 'Ethereum',
    testnet: false,
    walletName: 'Ethereum mainnet',
    explorer: 'https://etherscan.io',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    uniswap: {
      poolManager: '0x000000000004444c5dc75cB358380D2e3dE08A90',
      stateView: '0x7ffe42c4a5deea5b0fec41c94c136cf115597227',
      universalRouter: '0x66a9893cc07d91d95644aedd05d03f95e1dba8af',
    },
};

// Testnets exist in the dev server and in builds without a mainnet manifest only (__TESTNETS__, vite.config.ts).
const TESTNET_META: Record<number, NetworkMeta> = __TESTNETS__ ? {
  11155111: {
    chainId: 11155111,
    name: 'Sepolia',
    testnet: true,
    walletName: 'Sepolia testnet',
    explorer: 'https://sepolia.etherscan.io',
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
    uniswap: {
      poolManager: '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543',
      stateView: '0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c',
      universalRouter: '0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b',
    },
  },
} : {};

export const NETWORKS: Record<number, NetworkMeta> = { 1: MAINNET_META, ...TESTNET_META };

/** Only https URLs without credentials; anything else is ignored (an RPC URL is fetched by every visitor). */
export function parseRpcList(s: string | undefined | null): string[] {
  return (s ?? '')
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter((x) => {
      try {
        const u = new URL(x);
        return u.protocol === 'https:' && !u.username && !u.password;
      } catch {
        return false;
      }
    });
}

/**
 * Read endpoints for a chain: VITE_RPC_URLS_<chainId> first (a dedicated provider, set at build time; anything in a
 * static site is public, so use a key that is restricted to this domain), then the verified public list.
 */
// Only these keys are read. Never pass `import.meta.env` whole: the bundler would inline every VITE_* variable of the
// build machine (hosting providers add their own) into the public bundle.
const BUILD_ENV: Record<string, string | undefined> = {
  VITE_RPC_URLS_1: import.meta.env.VITE_RPC_URLS_1,
  VITE_RPC_LOG_RANGE_1: import.meta.env.VITE_RPC_LOG_RANGE_1,
  ...(__TESTNETS__ ? { VITE_RPC_URLS_11155111: import.meta.env.VITE_RPC_URLS_11155111, VITE_RPC_LOG_RANGE_11155111: import.meta.env.VITE_RPC_LOG_RANGE_11155111 } : {}),
};

export function rpcEndpoints(chainId: number, env: Record<string, string | undefined> = BUILD_ENV): RpcEndpoint[] {
  const shipped = ((endpoints.chains as Record<string, RpcEndpoint[]>)[String(chainId)] ?? []).map((e) => ({ ...e }));
  const extra = parseRpcList(env[`VITE_RPC_URLS_${chainId}`]).map((url) => ({
    url,
    operator: 'configured',
    logRange: Number(env[`VITE_RPC_LOG_RANGE_${chainId}`] ?? 1000) || 0,
  }));
  const seen = new Set<string>();
  return [...extra, ...shipped].filter((e) => (seen.has(e.url) ? false : (seen.add(e.url), true)));
}

export const txUrl = (n: NetworkMeta, hash: string) => `${n.explorer}/tx/${hash}`;
export const addressUrl = (n: NetworkMeta, a: string) => `${n.explorer}/address/${a}`;
export const blockUrl = (n: NetworkMeta, b: number | bigint) => `${n.explorer}/block/${b}`;
