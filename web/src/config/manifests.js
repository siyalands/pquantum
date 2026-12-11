// Deployment manifests drive the whole site. scripts/sync.mjs copies contracts/integration/deployments/<chainId>.json
// into src/generated/deployments/; every manifest found there becomes a selectable network, provided the chain is
// known in networks.ts (mainnet and Sepolia are). Dropping in 1.json and rebuilding is all mainnet needs.
//
// This module is light (no ABI, no viem): the shell renders from it before the chain libraries load. Contract
// ABIs are attached in config/deployments.ts, which only the lazily loaded chain code imports.
import { NETWORKS } from './networks';
const files = import.meta.glob('../generated/deployments/*.json', { eager: true, import: 'default' });
function build(m) {
    const network = NETWORKS[m.chainId];
    if (!network || m.dryRun)
        return null;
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
export const SITES = Object.values(files)
    .map(build)
    .filter((d) => d !== null)
    .sort((a, b) => (a.network.testnet === b.network.testnet ? a.chainId - b.chainId : a.network.testnet ? 1 : -1));
const envDefault = Number(import.meta.env.VITE_DEFAULT_CHAIN_ID ?? 11155111);
export const DEFAULT_SITE = SITES.find((d) => d.chainId === envDefault) ?? SITES[0];
export const siteFor = (chainId) => SITES.find((d) => d.chainId === chainId);
