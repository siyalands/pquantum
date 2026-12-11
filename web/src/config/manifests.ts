// Deployment manifests drive the whole site. scripts/sync.mjs copies contracts/integration/deployments/<chainId>.json
// into src/generated/deployments/; every manifest found there becomes a selectable network, provided the chain is
// known in networks.ts (mainnet and Sepolia are). Dropping in 1.json and rebuilding is all mainnet needs.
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

const files = import.meta.glob<Manifest>('../generated/deployments/*.json', { eager: true, import: 'default' });

function build(m: Manifest): Site | null {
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

const envDefault = Number(import.meta.env.VITE_DEFAULT_CHAIN_ID ?? 11155111);
export const DEFAULT_SITE: Site | undefined = SITES.find((d) => d.chainId === envDefault) ?? SITES[0];
export const siteFor = (chainId: number) => SITES.find((d) => d.chainId === chainId);
