// Outbound link to the collection on a marketplace. Mainnet only; the collection page there was checked to list
// this deployment's collection contract. The site itself has no marketplace features.
export function marketLink(chainId: number): { href: string; name: string } | null {
  return chainId === 1 ? { href: 'https://opensea.io/collection/pquantum', name: 'OpenSea' } : null;
}

/** The project's account on X. */
export const X_URL = 'https://x.com/pquantumxyz';
