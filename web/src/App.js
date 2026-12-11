import { jsx as _jsx } from "react/jsx-runtime";
import { Component, lazy, Suspense, useEffect } from 'react';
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
const TITLES = { '/': 'PQuantum', '/mine': 'Mine · PQuantum', '/collection': 'Collection · PQuantum', '/collection/mine': 'My NFTs · PQuantum', '/token': 'Token · PQuantum', '/docs': 'Docs · PQuantum' };
/** A render error in one page shows a message instead of a blank site. */
class Boundary extends Component {
    state = { error: null, path: this.props.path };
    static getDerivedStateFromError(error) {
        return { error };
    }
    static getDerivedStateFromProps(p, s) {
        return p.path !== s.path ? { error: null, path: p.path } : null;
    }
    render() {
        if (this.state.error) {
            return (_jsx("div", { className: "wrap section", children: _jsx(Empty, { title: "Something went wrong on this page", action: _jsx("button", { className: "btn", onClick: () => location.reload(), children: "Reload" }), children: /chunk|dynamically imported module|Failed to fetch/i.test(this.state.error.message) ? 'A newer version of the site was published. Reload to get it.' : 'Reload the page; your mining progress and solutions are kept.' }) }));
        }
        return this.props.children;
    }
}
function PageSkeleton() {
    return (_jsx("div", { className: "wrap section", "aria-busy": "true", children: _jsx(Skeleton, { w: "24ch" }) }));
}
export function App() {
    const path = useRoute();
    let page;
    let title = TITLES[path];
    let m;
    if (path === '/')
        page = _jsx(Home, {});
    else if (path === '/mine')
        page = _jsx(Mine, {});
    else if (path === '/collection')
        page = _jsx(Collection, { tab: "all" });
    else if (path === '/collection/mine')
        page = _jsx(Collection, { tab: "mine" });
    else if ((m = match('/nft/:id', path))) {
        page = _jsx(Nft, { idParam: m.id }, m.id);
        title = `NFT #${m.id.slice(0, 24)} · PQuantum`;
    }
    else if (path === '/token')
        page = _jsx(Token, {});
    else if (path === '/docs')
        page = _jsx(Docs, {});
    else if (path === ADMIN_PATH)
        page = _jsx(AdminGate, { path: path }); // not-found for everyone but the deployer
    else
        page = _jsx(NotFound, { path: path });
    useEffect(() => {
        document.title = title ?? 'PQuantum';
        window.scrollTo(0, 0);
    }, [path, title]);
    return (_jsx(Layout, { path: path, children: _jsx(Boundary, { path: path, children: _jsx(Suspense, { fallback: _jsx(PageSkeleton, {}), children: page }) }) }));
}
