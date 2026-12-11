// Entry point of the chain chunk: starts the shared services and prefetches data for routes.
import { queryClient } from './config';
import { siteFor } from '../config/manifests';
import { deploymentFor } from '../config/deployments';
import { protocolQuery } from '../state/protocol';
import { recordQuery, warmRecords } from '../state/tokens';
import { parseTokenId, match } from '../lib/route';
function currentDeployment() {
    let id = 0;
    try {
        id = Number(localStorage.getItem('pq.chain'));
    }
    catch { /* ignore */ }
    const site = siteFor(id) ?? siteFor(Number(import.meta.env.VITE_DEFAULT_CHAIN_ID ?? 11155111));
    return site ? deploymentFor(site.chainId) : undefined;
}
export function prefetchData(path) {
    const d = currentDeployment();
    if (!d)
        return;
    void queryClient.prefetchQuery(protocolQuery(d));
    const m = match('/nft/:id', path);
    const id = m ? parseTokenId(m.id) : null;
    if (id) {
        void warmRecords(queryClient, d, [id]).then(() => queryClient.prefetchQuery(recordQuery(d, id)));
    }
    else if (path === '/collection') {
        const s = queryClient.getQueryData(protocolQuery(d).queryKey);
        if (s) {
            const ids = [];
            for (let i = s.totalMinted; i > 0n && ids.length < 12; i--)
                ids.push(i);
            void warmRecords(queryClient, d, ids);
        }
    }
}
/** Kick off the first protocol read as soon as the chain code is here. */
export function start() {
    const d = currentDeployment();
    if (d)
        void queryClient.prefetchQuery(protocolQuery(d));
}
