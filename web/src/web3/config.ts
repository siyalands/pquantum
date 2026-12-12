// Chain configuration: wagmi (wallet connection), one RpcPool per chain for every read, and the shared query cache.
// Loaded lazily after the first paint (see main.tsx); nothing here runs before the shell is on screen.

import { createConfig, custom } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { QueryClient } from '@tanstack/react-query';
import { mainnet, sepolia } from 'viem/chains';
import type { Chain, Transport } from 'viem';
import { DEPLOYMENTS } from '../config/deployments';
import { rpcEndpoints } from '../config/networks';
import { RpcPool, RpcError } from './rpcPool';

const VIEM_CHAINS: Record<number, Chain> = __TESTNETS__ ? { 1: mainnet, 11155111: sepolia } : { 1: mainnet };

const session = (() => {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
})();

export const pools: Record<number, RpcPool> = {};
for (const d of DEPLOYMENTS) {
  pools[d.chainId] = new RpcPool({ chainId: d.chainId, endpoints: rpcEndpoints(d.chainId), storage: session });
}
export const poolFor = (chainId: number): RpcPool => {
  const p = pools[chainId];
  if (!p) throw new Error(`no RPC pool for chain ${chainId}`);
  return p;
};

const chains = DEPLOYMENTS.map((d) => VIEM_CHAINS[d.chainId]).filter(Boolean) as [Chain, ...Chain[]];

// viem sees one "custom" transport per chain; the pool behind it does failover, timeouts and backoff, so viem's own
// retries are off. JSON-RPC errors keep their code and data, so reverts decode into contract errors as usual.
const transports: Record<number, Transport> = {};
for (const c of chains) {
  const pool = poolFor(c.id);
  transports[c.id] = custom(
    {
      async request({ method, params }) {
        try {
          return await pool.request({ method, params: params as unknown[] });
        } catch (e) {
          if (e instanceof RpcError) throw { code: e.code, message: e.message, data: e.data };
          throw e;
        }
      },
    },
    { retryCount: 0, key: 'pq-pool', name: 'PQuantum RPC pool' },
  );
}

// Injected wallets only, discovered through EIP-6963 (multiInjectedProviderDiscovery); the generic "injected"
// connector covers wallets that only set window.ethereum. WalletConnect needs a project id from the owner: see
// README.md ("WalletConnect"); without VITE_WALLETCONNECT_PROJECT_ID nothing of it is bundled.
export const wagmiConfig = createConfig({
  chains,
  connectors: [injected({ shimDisconnect: true })],
  multiInjectedProviderDiscovery: true,
  transports,
  // Concurrent readContract calls within 16 ms go out as one Multicall3 eth_call.
  batch: { multicall: { wait: 16 } },
  pollingInterval: 12_000,
});

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig;
  }
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false, // polling resumes on its own when the tab is visible again
      refetchIntervalInBackground: false,
      retry: 3,
      retryDelay: (n) => Math.min(30_000, 1_000 * 2 ** n),
      staleTime: 10_000,
      gcTime: 30 * 60_000,
      structuralSharing: true,
    },
  },
});

let probing = false;
/** Start background work once: wallet reconnect and RPC ranking probes. */
export function startChainServices(reconnect: () => void) {
  if (probing) return;
  probing = true;
  reconnect();
  for (const p of Object.values(pools)) p.startProbing();
}
