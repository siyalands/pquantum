import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// Lazy islands of the layout (header wallet button, floating banners, footer chain status, RPC status dialog).
import { useSyncExternalStore } from 'react';
import { withWeb3 } from './Web3';
import { poolFor } from './config';
import { ConnectButton, WrongNetworkBanner } from '../components/wallet';
import { Dialog } from '../components/ui';
import { useProtocol } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { explainError } from '../lib/errors';
import { formatInt } from '../lib/format';
export const HeaderWallet = withWeb3(function HeaderWallet() {
    return _jsx(ConnectButton, { compact: true });
});
function RpcBanner() {
    const p = useProtocol();
    // Only when there is nothing to show at all; with earlier values on screen the status line says "updating".
    if (!p.error || p.data)
        return null;
    return (_jsx("div", { className: "banner floating", role: "alert", children: _jsxs("div", { className: "wrap", children: [_jsxs("span", { children: ["Cannot read the chain right now. ", explainError(p.error), " Retrying on its own."] }), _jsx("button", { className: "btn small", onClick: () => p.refetch(), children: "Retry now" })] }) }));
}
export const Banners = withWeb3(function Banners() {
    return (_jsxs(_Fragment, { children: [_jsx(WrongNetworkBanner, {}), _jsx(RpcBanner, {})] }));
});
export const FooterStatus = withWeb3(function FooterStatus() {
    const d = useDeployment();
    const p = useProtocol();
    if (p.data?.blockNumber == null)
        return _jsxs(_Fragment, { children: ["Reading ", d.network.name, "\u2026"] });
    return (_jsxs(_Fragment, { children: ["Read from ", d.network.name, " at block ", formatInt(p.data.blockNumber), p.stale ? _jsxs("span", { className: "muted", children: [" \u00B7 updating (last read ", p.ageSeconds, "s ago)"] }) : null, "."] }));
});
function usePoolHealth(chainId) {
    const pool = poolFor(chainId);
    // re-render on every health change; the snapshot is a cheap string
    useSyncExternalStore((f) => pool.subscribe(f), () => pool.endpoints.map((e) => `${e.url}${e.cooldownUntil}${e.dead}${Math.round(e.latency)}`).join('|'));
    return pool;
}
export const RpcDialog = withWeb3(function RpcDialog({ open, onClose }) {
    const d = useDeployment();
    const pool = usePoolHealth(d.chainId);
    const now = Date.now();
    return (_jsx(Dialog, { open: open, onClose: onClose, title: "RPC status", children: _jsxs("div", { className: "stack", children: [_jsxs("p", { className: "small", children: ["Everything on this site is read from ", d.network.name, " through public RPC endpoints run by different operators. The fastest healthy one answers; when one fails, rate-limits or lags, the next one takes over. Transactions do not use these: your wallet sends them through its own connection."] }), _jsx("ol", { className: "small mono", style: { margin: 0, paddingLeft: 20 }, children: pool.ranked().concat(pool.endpoints.filter((e) => !pool.ranked().includes(e))).map((e) => (_jsxs("li", { className: "break", children: [new URL(e.url).host, " ", _jsxs("span", { className: "muted", children: ["(", e.operator, ")"] }), ' ', e.dead ? 'wrong chain, not used' : e.cooldownUntil > now ? `resting ${Math.ceil((e.cooldownUntil - now) / 1000)} s${e.lastError ? ` (${e.lastError.slice(0, 60)})` : ''}` : e.requests ? `${Math.round(e.latency)} ms` : 'standby'] }, e.url))) })] }) }));
});
