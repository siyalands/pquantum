// Which deployment the site shows (light: manifest data only, no chain libraries).
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_SITE, SITES, siteFor, type Site } from '../config/manifests';

interface Ctx {
  site: Site;
  setChainId: (id: number) => void;
}
const SiteContext = createContext<Ctx | null>(null);
const KEY = 'pq.chain';

function savedChain(): number {
  try {
    const saved = Number(localStorage.getItem(KEY));
    return siteFor(saved) ? saved : (DEFAULT_SITE?.chainId ?? 0);
  } catch {
    return DEFAULT_SITE?.chainId ?? 0;
  }
}

export function SiteProvider({ children }: { children: ReactNode }) {
  const [chainId, setChainId] = useState<number>(savedChain);
  useEffect(() => {
    try { localStorage.setItem(KEY, String(chainId)); } catch { /* private mode */ }
  }, [chainId]);
  const site = siteFor(chainId) ?? DEFAULT_SITE;
  const value = useMemo(() => (site ? { site, setChainId } : null), [site]);
  if (!value) {
    return (
      <main className="wrap section">
        <h1>No deployment</h1>
        <p>No deployment manifest was found. Run <code>npm run sync</code> in web/ and rebuild.</p>
      </main>
    );
  }
  return <SiteContext.Provider value={value}>{children}</SiteContext.Provider>;
}

export function useSite(): Site {
  const c = useContext(SiteContext);
  if (!c) throw new Error('useSite outside SiteProvider');
  return c.site;
}
export function useSetChain() {
  const c = useContext(SiteContext);
  if (!c) throw new Error('useSetChain outside SiteProvider');
  return c.setChainId;
}
export const allSites = SITES;
