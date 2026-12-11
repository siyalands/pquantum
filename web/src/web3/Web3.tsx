// Context bridge for lazily loaded parts of the page. The chain libraries load after the first paint, so instead of
// one WagmiProvider at the root, every lazy island (header wallet button, banners, live numbers, pages) wraps itself
// in <Web3>. All islands share one wagmi config and one query cache, so state is shared and requests are deduped.
// WagmiContext.Provider is used rather than WagmiProvider: the latter's hydration runs on every render of every
// instance; reconnect runs once, in startChainServices.

import { useEffect, type ReactNode } from 'react';
import { WagmiContext } from 'wagmi';
import { reconnect } from 'wagmi/actions';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient, startChainServices, wagmiConfig } from './config';

export function Web3({ children }: { children: ReactNode }) {
  useEffect(() => startChainServices(() => void reconnect(wagmiConfig)), []);
  return (
    <WagmiContext.Provider value={wagmiConfig}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiContext.Provider>
  );
}

/** Wraps a component so it can be rendered outside any provider (used as the default export of lazy islands). */
export function withWeb3<P extends object>(C: (p: P) => ReactNode) {
  const W = (p: P) => (
    <Web3>
      <C {...p} />
    </Web3>
  );
  W.displayName = `Web3(${(C as { name?: string }).name ?? 'island'})`;
  return W;
}
