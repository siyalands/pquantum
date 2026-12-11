// Deployment manifests drive the whole site. scripts/sync.mjs copies contracts/integration/deployments/<chainId>.json
// into src/generated/deployments/; every manifest found there becomes a selectable network, provided the chain is
// known in networks.ts (mainnet and Sepolia are). Dropping in 1.json and rebuilding is all mainnet needs.

import type { Address, Hex } from 'viem';
import { collectionAbi, hookAbi, testnetCollectionAbi, testnetHookAbi, tokenAbi } from '../generated/abi';
import { NETWORKS, type NetworkMeta } from './networks';

export interface Manifest {
  chainId: number;
  dryRun: boolean;
  testnetVariants: boolean;
  fromBlock: number;
  deployTimestamp: number;
  addresses: {
    collection: Address; hook: Address; token: Address; primes: Address; renderer: Address;
    poolManager: Address; weth: Address; project: Address; sweeper?: Address; deployer: Address; create2Deployer: Address;
  };
  constants: {
    collectionName: string; collectionSymbol: string; tokenName: string; tokenSymbol: string; tokenDecimals: number;
    startBits: number; launchBits: number; mintStart: number; tradingOpensAt: number;
    launchPriceWei: string; priceEpoch0Wei: string; feeBps: number; decayStartBps: number; decayWindowSeconds: number;
    priceLimitBps: number; capDivisor: number; openGasFloor: number; projectBps: number; royaltyBps: number; hookFlags: number;
  };
  pool: {
    currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address;
    poolId: Hex; tickLower: number; tickUpper: number; initSqrtPriceX96: string;
  };
}

export interface Deployment {
  manifest: Manifest;
  network: NetworkMeta;
  chainId: number;
  collection: { address: Address; abi: typeof testnetCollectionAbi };
  hook: { address: Address; abi: typeof testnetHookAbi };
  token: { address: Address; abi: typeof tokenAbi };
  priceEpoch0: bigint;
  launchPrice: bigint;
  tradingOpensAt: bigint;
}

const files = import.meta.glob<Manifest>('../generated/deployments/*.json', { eager: true, import: 'default' });

function build(m: Manifest): Deployment | null {
  const network = NETWORKS[m.chainId];
  if (!network || m.dryRun) return null;
  // The mainnet ABIs are subsets of the testnet ones (the variants only add sweep()/SWEEPER()), so one ABI type
  // serves both; the runtime ABI is the matching one.
  const cAbi = (m.testnetVariants ? testnetCollectionAbi : collectionAbi) as typeof testnetCollectionAbi;
  const hAbi = (m.testnetVariants ? testnetHookAbi : hookAbi) as typeof testnetHookAbi;
  return {
    manifest: m,
    network,
    chainId: m.chainId,
    collection: { address: m.addresses.collection, abi: cAbi },
    hook: { address: m.addresses.hook, abi: hAbi },
    token: { address: m.addresses.token, abi: tokenAbi },
    priceEpoch0: BigInt(m.constants.priceEpoch0Wei),
    launchPrice: BigInt(m.constants.launchPriceWei),
    tradingOpensAt: BigInt(m.constants.tradingOpensAt),
  };
}

export const DEPLOYMENTS: Deployment[] = Object.values(files)
  .map(build)
  .filter((d): d is Deployment => d !== null)
  .sort((a, b) => (a.network.testnet === b.network.testnet ? a.chainId - b.chainId : a.network.testnet ? 1 : -1));

const envDefault = Number(import.meta.env.VITE_DEFAULT_CHAIN_ID ?? 11155111);
export const DEFAULT_DEPLOYMENT: Deployment | undefined = DEPLOYMENTS.find((d) => d.chainId === envDefault) ?? DEPLOYMENTS[0];

export const deploymentFor = (chainId: number) => DEPLOYMENTS.find((d) => d.chainId === chainId);
