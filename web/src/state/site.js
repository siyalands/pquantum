import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// Which deployment the site shows (light: manifest data only, no chain libraries).
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_SITE, SITES, siteFor } from '../config/manifests';
const SiteContext = createContext(null);
const KEY = 'pq.chain';
function savedChain() {
    try {
        const saved = Number(localStorage.getItem(KEY));
        return siteFor(saved) ? saved : (DEFAULT_SITE?.chainId ?? 0);
    }
    catch {
        return DEFAULT_SITE?.chainId ?? 0;
    }
}
export function SiteProvider({ children }) {
    const [chainId, setChainId] = useState(savedChain);
    useEffect(() => {
        try {
            localStorage.setItem(KEY, String(chainId));
        }
        catch { /* private mode */ }
    }, [chainId]);
    const site = siteFor(chainId) ?? DEFAULT_SITE;
    const value = useMemo(() => (site ? { site, setChainId } : null), [site]);
    if (!value) {
        return (_jsxs("main", { className: "wrap section", children: [_jsx("h1", { children: "No deployment" }), _jsxs("p", { children: ["No deployment manifest was found. Run ", _jsx("code", { children: "npm run sync" }), " in web/ and rebuild."] })] }));
    }
    return _jsx(SiteContext.Provider, { value: value, children: children });
}
export function useSite() {
    const c = useContext(SiteContext);
    if (!c)
        throw new Error('useSite outside SiteProvider');
    return c.site;
}
export function useSetChain() {
    const c = useContext(SiteContext);
    if (!c)
        throw new Error('useSetChain outside SiteProvider');
    return c.setChainId;
}
export const allSites = SITES;
