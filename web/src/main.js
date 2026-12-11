import { jsx as _jsx } from "react/jsx-runtime";
import { createRoot } from 'react-dom/client';
import { SiteProvider } from './state/site';
import { ClockProvider } from './state/clock';
import { App } from './App';
import { loadChain, markChainReady, warmAllPages } from './prefetch';
import './styles/global.css';
// First paint needs only React, the shell and the CSS. The chain code (viem, wagmi, query cache) starts loading at
// once in parallel and fills in the live parts; page chunks load when the browser is idle; the miner (and its WASM)
// loads only on the Mine page, or at idle when a job from an earlier visit is still running.
//
// No <StrictMode>: its double-mounted effects would start two miner clients on the same IndexedDB in development.
createRoot(document.getElementById('root')).render(_jsx(SiteProvider, { children: _jsx(ClockProvider, { children: _jsx(App, {}) }) }));
loadChain().then((m) => {
    markChainReady(m);
    m.start();
});
const idle = (f, timeout) => 'requestIdleCallback' in window ? requestIdleCallback(f, { timeout }) : setTimeout(f, Math.min(timeout, 1500));
idle(() => {
    warmAllPages();
    try {
        if (localStorage.getItem('pq.miner.active') === '1')
            void import('./state/miner').then((m) => m.ensureMiner());
    }
    catch { /* private mode */ }
}, 4000);
