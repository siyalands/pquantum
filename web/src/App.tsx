import { lazy, Suspense, useEffect } from 'react';
import { match, useRoute, Link } from './router';
import { Layout } from './components/layout';
import { Home } from './pages/Home';
import { Empty, Skeleton } from './components/ui';

// Pages other than Home load on demand to keep the first download small.
const Mine = lazy(() => import('./pages/Mine').then((m) => ({ default: m.Mine })));
const Collection = lazy(() => import('./pages/Collection').then((m) => ({ default: m.Collection })));
const Nft = lazy(() => import('./pages/Nft').then((m) => ({ default: m.Nft })));
const Token = lazy(() => import('./pages/Token').then((m) => ({ default: m.Token })));
const Docs = lazy(() => import('./pages/Docs').then((m) => ({ default: m.Docs })));

const TITLES: Record<string, string> = { '/': 'PQuantum', '/mine': 'Mine · PQuantum', '/collection': 'Collection · PQuantum', '/collection/mine': 'My NFTs · PQuantum', '/token': 'Token · PQuantum', '/docs': 'Docs · PQuantum' };

export function App() {
  const path = useRoute();
  let page;
  let title = TITLES[path];
  let m: Record<string, string> | null;
  if (path === '/') page = <Home />;
  else if (path === '/mine') page = <Mine />;
  else if (path === '/collection') page = <Collection tab="all" />;
  else if (path === '/collection/mine') page = <Collection tab="mine" />;
  else if ((m = match('/nft/:id', path))) { page = <Nft idParam={m.id} key={m.id} />; title = `NFT #${m.id} · PQuantum`; }
  else if (path === '/token') page = <Token />;
  else if (path === '/docs') page = <Docs />;
  else page = (
    <div className="wrap section">
      <Empty title="Page not found" action={<Link to="/" className="btn plain">Home</Link>}>There is nothing at {path}.</Empty>
    </div>
  );
  useEffect(() => {
    document.title = title ?? 'PQuantum';
    window.scrollTo(0, 0);
  }, [path, title]);
  return (
    <Layout path={path}>
      <Suspense fallback={<div className="wrap section" aria-busy="true"><Skeleton w="24ch" /></div>}>{page}</Suspense>
    </Layout>
  );
}
