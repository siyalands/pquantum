import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from '../router';
import { allSites, useSite, useSetChain } from '../state/site';
import { addressUrl } from '../config/networks';
import { Mark } from './ui';
// Parts that need the chain code are lazy islands with same-size placeholders, so the shell paints first and
// nothing moves when they arrive. Banners float over the page (fixed), so they never push content down.
const HeaderWallet = lazy(() => import('../web3/islands').then((m) => ({ default: m.HeaderWallet })));
const Banners = lazy(() => import('../web3/islands').then((m) => ({ default: m.Banners })));
const FooterStatus = lazy(() => import('../web3/islands').then((m) => ({ default: m.FooterStatus })));
const RpcDialog = lazy(() => import('../web3/islands').then((m) => ({ default: m.RpcDialog })));
const NAV = [
    { to: '/mine', label: 'Mine' },
    { to: '/collection', label: 'Collection' },
    { to: '/token', label: 'Token' },
    { to: '/docs', label: 'Docs' },
];
export function Layout({ path, children }) {
    const d = useSite();
    const [menu, setMenu] = useState(false);
    useEffect(() => setMenu(false), [path]);
    useEffect(() => {
        document.body.style.overflow = menu ? 'hidden' : '';
    }, [menu]);
    const active = (to) => path === to || path.startsWith(to + '/') || (to === '/collection' && path.startsWith('/nft/'));
    return (_jsxs(_Fragment, { children: [_jsx("a", { className: "skip", href: "#main", onClick: (e) => { e.preventDefault(); document.getElementById('main')?.focus(); }, children: "Skip to content" }), d.network.testnet ? (_jsx("div", { className: "testnet-strip", role: "note", children: _jsxs("div", { className: "wrap", children: [_jsx("b", { children: "TESTNET" }), _jsxs("span", { children: [d.network.name, ". Test ETH only. The contracts are unaudited; the testnet versions include a sweep for the deployer."] })] }) })) : null, _jsx("header", { className: "header", children: _jsxs("div", { className: "wrap", children: [_jsxs(Link, { to: "/", className: "brand plain", "aria-label": "PQuantum home", children: [_jsx(Mark, { size: 26, title: "" }), _jsxs("span", { children: [_jsx("b", { children: "PQ" }), "uantum"] })] }), _jsx("nav", { className: `nav${menu ? ' open' : ''}`, id: "site-nav", "aria-label": "Main", children: NAV.map((n) => (_jsx(Link, { to: n.to, "aria-current": active(n.to) ? 'page' : undefined, children: n.label }, n.to))) }), _jsx("span", { className: "spacer" }), _jsxs("span", { className: "net-badge", title: `Chain id ${d.chainId}`, children: [d.network.name, d.network.testnet ? ' · testnet' : ''] }), _jsx("span", { className: "wallet-slot", children: _jsx(Suspense, { fallback: _jsx("button", { className: "btn small", disabled: true, children: "Connect wallet" }), children: _jsx(HeaderWallet, {}) }) }), _jsx("button", { className: "icon-btn menu-btn", "aria-expanded": menu, "aria-controls": "site-nav", "aria-label": menu ? 'Close menu' : 'Open menu', onClick: () => setMenu((m) => !m), children: _jsx("svg", { width: "18", height: "14", viewBox: "0 0 18 14", "aria-hidden": "true", children: menu ? _jsx("path", { d: "M2 1l14 12M16 1L2 13", stroke: "currentColor", strokeWidth: "1.5" }) : _jsx("path", { d: "M0 1h18M0 7h18M0 13h18", stroke: "currentColor", strokeWidth: "1.5" }) }) })] }) }), _jsx(Suspense, { fallback: null, children: _jsx(Banners, {}) }), _jsx("main", { id: "main", tabIndex: -1, style: { outline: 'none' }, children: children }), _jsx(Footer, {})] }));
}
function Footer() {
    const d = useSite();
    const setChain = useSetChain();
    const [rpcOpen, setRpcOpen] = useState(false);
    return (_jsxs("footer", { className: "footer", children: [_jsx("div", { className: "wrap", children: _jsxs("div", { className: "cols", children: [_jsxs("div", { children: [_jsxs("div", { className: "row", style: { color: 'var(--paper)' }, children: [_jsx(Mark, { size: 22, title: "" }), _jsxs("span", { children: [_jsx("b", { children: "PQ" }), "uantum"] })] }), _jsx("p", { style: { marginTop: 12 }, children: "Proof of work on Ethereum: break a small elliptic-curve lock in your browser, mint an NFT. The contracts are unaudited. Nothing on this site is financial advice." }), _jsx("p", { className: "small footer-status", style: { marginTop: 12 }, children: _jsx(Suspense, { fallback: _jsxs(_Fragment, { children: ["Reading ", d.network.name, "\u2026"] }), children: _jsx(FooterStatus, {}) }) })] }), _jsxs("div", { children: [_jsx("span", { className: "label", children: "Contracts" }), _jsxs("ul", { children: [_jsx("li", { children: _jsx("a", { href: addressUrl(d.network, d.addresses.collection), target: "_blank", rel: "noopener noreferrer", children: "Collection (NFT)" }) }), _jsx("li", { children: _jsx("a", { href: addressUrl(d.network, d.addresses.token), target: "_blank", rel: "noopener noreferrer", children: "Token (PQ)" }) }), _jsx("li", { children: _jsx("a", { href: addressUrl(d.network, d.addresses.hook), target: "_blank", rel: "noopener noreferrer", children: "Hook (pool)" }) }), _jsx("li", { children: _jsx(Link, { to: "/docs", children: "All addresses in the docs" }) })] })] }), _jsxs("div", { children: [_jsx("span", { className: "label", children: "Site" }), _jsxs("ul", { children: [_jsx("li", { children: _jsx("button", { className: "linklike", onClick: () => setRpcOpen(true), children: "RPC status" }) }), allSites.length > 1 ? (_jsx("li", { children: _jsxs("label", { className: "small", children: ["Network", ' ', _jsx("select", { className: "select", value: d.chainId, onChange: (e) => setChain(Number(e.target.value)), style: { minHeight: 36, width: 'auto' }, children: allSites.map((x) => _jsx("option", { value: x.chainId, children: x.network.name }, x.chainId)) })] }) })) : null, _jsx("li", { children: _jsx("a", { href: "OFL-IBM-Plex-Mono.txt", children: "Font licence (IBM Plex Mono, OFL)" }) }), _jsx("li", { children: _jsx(Link, { to: "/docs", children: "Risks" }) })] })] })] }) }), rpcOpen ? (_jsx(Suspense, { fallback: null, children: _jsx(RpcDialog, { open: true, onClose: () => setRpcOpen(false) }) })) : null] }));
}
