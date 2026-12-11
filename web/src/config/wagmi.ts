import { createConfig, fallback, http } from 'wagmi';
import { injected } from 'wagmi/connectors/injected';
import type { Chain, Transport } from 'viem';
import { DEPLOYMENTS } from './deployments';
import { rpcUrls } from './networks';

// Only browser (injected) wallets: no WalletConnect project id and no third-party SDK is bundled. Wallets that
// announce themselves through EIP-6963 are discovered automatically.
const chains = DEPLOYMENTS.map((d) => d.network.chain) as [Chain, ...Chain[]];

const transports: Record<number, Transport> = {};
for (const c of chains) {
  transports[c.id] = fallback(
    rpcUrls(c.id).map((url) => http(url, { batch: { wait: 16 }, timeout: 15_000, retryCount: 1 })),
    { rank: false, retryCount: 1 },
  );
}

export const wagmiConfig = createConfig({
  chains,
  connectors: [injected({ shimDisconnect: true })],
  multiInjectedProviderDiscovery: true,
  transports,
  batch: { multicall: { wait: 16 } },
  pollingInterval: 6_000,
});

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig;
  }
}
