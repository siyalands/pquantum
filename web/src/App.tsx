import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react';
import { match, useRoute } from './router';
import { NotFound } from './components/NotFound';
import { ADMIN_PATH } from './lib/admin';
import { Layout } from './components/layout';
import { Home } from './pages/Home';
import { Empty, Skeleton } from './components/ui';
import { pageLoaders } from './prefetch';

// Pages other than Home load on demand (and are prefetched on hover and at idle, see prefetch.ts).
const Mine = lazy(() => pageLoaders.mine().then((m) => ({ default: m.Mine })));
const Collection = lazy(() => pageLoaders.collection().then((m) => ({ default: m.Collection })));
const Nft = lazy(() => pageLoaders.nft().then((m) => ({ default: m.Nft })));
const Token = lazy(() => pageLoaders.token().then((m) => ({ default: m.Token })));
const Docs = lazy(() => pageLoaders.docs().then((m) => ({ default: m.Docs })));
// Not in pageLoaders (never prefetched): only fetched by someone who opens this path.
const AdminGate = lazy(() => import('./pages/AdminGate').then((m) => ({ default: m.AdminGate })));

const TITLES: Record<string, string> = { '/': 'PQuantum', '/mine': 'Mine · PQuantum', '/collection': 'Collection · PQuantum', '/collection/mine': 'My NFTs · PQuantum', '/token': 'Token · PQuantum', '/docs': 'Docs · PQuantum' };

/** A render error in one page shows a message instead of a blank site. */
class Boundary extends Component<{ children: ReactNode; path: string }, { error: Error | null; path: string }> {
  state = { error: null as Error | null, path: this.props.path };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  static getDerivedStateFromProps(p: { path: string }, s: { path: string; error: Error | null }) {
    return p.path !== s.path ? { error: null, path: p.path } : null;
  }
  render() {
    if (this.state.error) {
      return (
        <div className="wrap section">
          <Empty title="Something went wrong on this page" action={<button className="btn" onClick={() => location.reload()}>Reload</button>}>
            {/chunk|dynamically imported module|Failed to fetch/i.test(this.state.error.message) ? 'A newer version of the site was published. Reload to get it.' : 'Reload the page; your mining progress and solutions are kept.'}
          </Empty>
        </div>
      );
    }
    return this.props.children;
  }
}

function PageSkeleton() {
  return (
    <div className="wrap section" aria-busy="true">
      <Skeleton w="24ch" />
    </div>
  );
}

export function App() {
  const path = useRoute();
  let page;
  let title = TITLES[path];
  let m: Record<string, string> | null;
  if (path === '/') page = <Home />;
  else if (path === '/mine') page = <Mine />;
  else if (path === '/collection') page = <Collection tab="all" />;
  else if (path === '/collection/mine') page = <Collection tab="mine" />;
  else if ((m = match('/nft/:id', path))) { page = <Nft idParam={m.id} key={m.id} />; title = `NFT #${m.id.slice(0, 24)} · PQuantum`; }
  else if (path === '/token') page = <Token />;
  else if (path === '/docs') page = <Docs />;
  else if (path === ADMIN_PATH) page = <AdminGate path={path} />; // not-found for everyone but the deployer
  else page = <NotFound path={path} />;
  useEffect(() => {
    document.title = title ?? 'PQuantum';
    window.scrollTo(0, 0);
  }, [path, title]);
  return (
    <Layout path={path}>
      <Boundary path={path}>
        <Suspense fallback={<PageSkeleton />}>{page}</Suspense>
      </Boundary>
    </Layout>
  );
}
