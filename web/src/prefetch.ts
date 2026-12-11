// Code and data warm-up. Page chunks load on hover/focus/touch of a link and, for every page, once the browser is
// idle after the first view; chain data for a page is prefetched into the shared query cache (when the chain code is
// already loaded), so a page switch renders from cache at once and refreshes in the background.

import { match } from './lib/route';

export const pageLoaders = {
  mine: () => import('./pages/Mine'),
  collection: () => import('./pages/Collection'),
  nft: () => import('./pages/Nft'),
  token: () => import('./pages/Token'),
  docs: () => import('./pages/Docs'),
};

let chain: Promise<typeof import('./web3/warm')> | null = null;
/** The chain code (viem, wagmi, query cache). Loaded right after the first paint by main.tsx. */
export function loadChain() {
  if (!chain) chain = import('./web3/warm');
  return chain;
}
let chainReady: typeof import('./web3/warm') | null = null;
export function chainLoaded() {
  return chainReady;
}

const done = new Set<string>();
export function prefetchRoute(path: string) {
  const key = path.startsWith('/nft/') ? 'nft' : path.startsWith('/collection') ? 'collection' : path.slice(1);
  const load = pageLoaders[key as keyof typeof pageLoaders];
  if (load && !done.has(key)) {
    done.add(key);
    load().catch(() => done.delete(key));
  }
  // data: only if the chain code is already there (never load it early just for a hover)
  if (chainReady) chainReady.prefetchData(path);
  else if (chain) void chain.then((m) => m.prefetchData(path));
}

export function warmAllPages() {
  for (const [k, f] of Object.entries(pageLoaders)) {
    if (k === 'mine') continue; // pulls in the miner; loaded on hover/focus of a Mine link only
    if (done.has(k)) continue;
    done.add(k);
    f().catch(() => done.delete(k));
  }
}

export function markChainReady(m: typeof import('./web3/warm')) {
  chainReady = m;
}

export const nftIdFrom = (path: string) => match('/nft/:id', path)?.id;
