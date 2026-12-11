// Full deployments (manifest + contract ABIs) for the chain code. Loaded lazily with viem/wagmi; the shell uses
// config/manifests.ts instead.
import { collectionAbi, hookAbi, testnetCollectionAbi, testnetHookAbi, tokenAbi } from '../generated/abi';
import { SITES } from './manifests';
function build(s) {
    // The mainnet ABIs are subsets of the testnet ones (the variants only add sweep()/SWEEPER()), so one ABI type
    // serves both; the runtime ABI is the matching one.
    const cAbi = (s.manifest.testnetVariants ? testnetCollectionAbi : collectionAbi);
    const hAbi = (s.manifest.testnetVariants ? testnetHookAbi : hookAbi);
    return {
        ...s,
        collection: { address: s.addresses.collection, abi: cAbi },
        hook: { address: s.addresses.hook, abi: hAbi },
        token: { address: s.addresses.token, abi: tokenAbi },
    };
}
export const DEPLOYMENTS = SITES.map(build);
export const deploymentFor = (chainId) => DEPLOYMENTS.find((d) => d.chainId === chainId);
