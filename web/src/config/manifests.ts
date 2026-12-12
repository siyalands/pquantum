// Deployment manifests drive the whole site. scripts/sync.mjs copies contracts/integration/deployments/<chainId>.json
// into src/generated/deployments/; a manifest found there becomes a network of the site, provided the chain is
// known in networks.ts (mainnet and Sepolia are).
//
// Which networks, and which one first (the rule of src/config/published.mjs):
//   - a production build with a mainnet manifest (1.json) knows Ethereum mainnet ONLY: the build drops every other
//     manifest, so there is no network selector and no testnet in the published site;
//   - a production build without a mainnet manifest shows the testnet manifests (today: Sepolia);
//   - the dev server shows every synced manifest. Mainnet is the default there too; VITE_DEFAULT_CHAIN_ID picks
//     another one for development.
//
// This module is light (no ABI, no viem): the shell renders from it before the chain libraries load. Contract
// ABIs are attached in config/deployments.ts, which only the lazily loaded chain code imports.

import { NETWORKS, type NetworkMeta } from './networks';

type Address = `0x${string}`;
type Hex = `0x${string}`;

export interface Manifest {
  chainId: number;
  dryRun: boolean;
  testnetVariants: boolean;
  fromBlock: number;
  deployTimestamp: number;
  renderer?: { placeholder?: boolean };
  addresses: {
    collection: Address; hook: Address; token: Address; primes: Address; renderer: Address;
    poolManager: Address; weth: Address; project: Address; sweeper?: Address; deployer: Address; create2Deployer: Address;
  };
  constants: {
    collectionName: string; collectionSymbol: string; tokenName: string; tokenSymbol: string; tokenDecimals: number;
    startBits: number; launchBits: number; mintStart: number; tradingOpensAt: number;
    launchPriceWei: string; priceEpoch0Wei: string; feeBps: number; decayStartBps: number; decayWindowSeconds: number;
    priceLimitBps: number; capDivisor: number; openGasFloor?: number; projectBps: number; royaltyBps: number; hookFlags: number;
  };
  pool: {
    currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address;
    poolId: Hex; tickLower: number; tickUpper: number; initSqrtPriceX96: string;
  };
}

export interface Site {
  manifest: Manifest;
  network: NetworkMeta;
  chainId: number;
  addresses: { collection: Address; hook: Address; token: Address };
  priceEpoch0: bigint;
  launchPrice: bigint;
  tradingOpensAt: bigint;
}

// A manifest the build dropped (not in the published set) arrives here as null.
const files = import.meta.glob<Manifest | null>('../generated/deployments/*.json', { eager: true, import: 'default' });

function build(m: Manifest | null): Site | null {
  if (!m) return null;
  const network = NETWORKS[m.chainId];
  if (!network || m.dryRun) return null;
  return {
    manifest: m,
    network,
    chainId: m.chainId,
    addresses: { collection: m.addresses.collection, hook: m.addresses.hook, token: m.addresses.token },
    priceEpoch0: BigInt(m.constants.priceEpoch0Wei),
    launchPrice: BigInt(m.constants.launchPriceWei),
    tradingOpensAt: BigInt(m.constants.tradingOpensAt),
  };
}

export const SITES: Site[] = Object.values(files)
  .map(build)
  .filter((d): d is Site => d !== null)
  .sort((a, b) => (a.network.testnet === b.network.testnet ? a.chainId - b.chainId : a.network.testnet ? 1 : -1));

/** Mainnet when it is there (SITES is sorted mainnet first); an explicit VITE_DEFAULT_CHAIN_ID wins if that chain exists. */
export function pickDefault<T extends { chainId: number }>(sites: T[], envChainId: string | undefined): T | undefined {
  const wanted = envChainId ? Number(envChainId) : NaN;
  return sites.find((d) => d.chainId === wanted) ?? sites[0];
}
export const DEFAULT_SITE: Site | undefined = pickDefault(SITES, import.meta.env.VITE_DEFAULT_CHAIN_ID);
export const siteFor = (chainId: number) => SITES.find((d) => d.chainId === chainId);
