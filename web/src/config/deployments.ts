// Full deployments (manifest + contract ABIs) for the chain code. Loaded lazily with viem/wagmi; the shell uses
// config/manifests.ts instead.

import type { Address } from 'viem';
import { collectionAbi, hookAbi, testnetCollectionAbi, testnetHookAbi, tokenAbi } from '../generated/abi';
import { SITES, type Site } from './manifests';

export interface Deployment extends Site {
  collection: { address: Address; abi: typeof testnetCollectionAbi };
  hook: { address: Address; abi: typeof testnetHookAbi };
  token: { address: Address; abi: typeof tokenAbi };
}

function build(s: Site): Deployment {
  // The mainnet ABIs are subsets of the testnet ones (the variants only add sweep()/SWEEPER()), so one ABI type
  // serves both; the runtime ABI is the matching one (manifest.testnetVariants). A build without testnets
  // (__TESTNETS__ false) does not contain the testnet ABIs at all.
  const cAbi = (__TESTNETS__ && s.manifest.testnetVariants ? testnetCollectionAbi : collectionAbi) as typeof testnetCollectionAbi;
  const hAbi = (__TESTNETS__ && s.manifest.testnetVariants ? testnetHookAbi : hookAbi) as typeof testnetHookAbi;
  return {
    ...s,
    collection: { address: s.addresses.collection, abi: cAbi },
    hook: { address: s.addresses.hook, abi: hAbi },
    token: { address: s.addresses.token, abi: tokenAbi },
  };
}

export const DEPLOYMENTS: Deployment[] = SITES.map(build);
export const deploymentFor = (chainId: number) => DEPLOYMENTS.find((d) => d.chainId === chainId);
