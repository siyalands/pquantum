import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef } from 'react';
import { useSite } from '../state/site';
import { addressUrl, txUrl } from '../config/networks';
import { shortAddr } from '../lib/format';
// ---------------------------------------------------------------- brand mark
// The mark: the 10 points of y² = x³ − 3x + 6 over F₇ (brand/README.txt), 6 cells wide, 7 high, lock point in Lock.
const CELLS = [[0, 5], [0, 1], [1, 4], [1, 2], [3, 6], [3, 0], [4, 5], [4, 1], [5, 4]];
const LOCK_CELL = [5, 2];
export function Mark({ size = 28, title = 'PQuantum' }) {
    return (_jsxs("svg", { width: (size * 6) / 7, height: size, viewBox: "0 0 6 7", role: "img", "aria-label": title, shapeRendering: "crispEdges", children: [CELLS.map(([x, y]) => _jsx("rect", { x: x, y: y, width: "1", height: "1", fill: "var(--paper)" }, `${x}-${y}`)), _jsx("rect", { x: LOCK_CELL[0], y: LOCK_CELL[1], width: "1", height: "1", fill: "var(--lock)" })] }));
}
/** The mark on its full 7 × 7 field with idle dots (brand: 96 px and up). */
export function MarkField({ className }) {
    const on = new Set(CELLS.map(([x, y]) => `${x + 1},${y}`));
    const lock = `${LOCK_CELL[0] + 1},${LOCK_CELL[1]}`;
    const items = [];
    for (let x = 0; x < 7; x++)
        for (let y = 0; y < 7; y++) {
            const k = `${x},${y}`;
            if (k === lock)
                items.push(_jsx("rect", { x: x * 10, y: y * 10, width: "10", height: "10", fill: "var(--lock)" }, k));
            else if (on.has(k))
                items.push(_jsx("rect", { x: x * 10, y: y * 10, width: "10", height: "10", fill: "var(--paper)" }, k));
            else
                items.push(_jsx("rect", { x: x * 10 + 4, y: y * 10 + 4, width: "2", height: "2", fill: "var(--rule)" }, k));
        }
    return (_jsx("svg", { className: className, viewBox: "-5 -5 80 80", role: "img", "aria-label": "The PQuantum mark: every point of the curve y\u00B2 = x\u00B3 \u2212 3x + 6 over the field of 7 elements, with the lock point in red", shapeRendering: "crispEdges", children: items }));
}
export function Wordmark() {
    return (_jsxs("span", { className: "brand-word", "aria-hidden": "true", children: [_jsx("b", { children: "PQ" }), "uantum"] }));
}
// ---------------------------------------------------------------- small pieces
export function Skeleton({ w = '6ch' }) {
    return _jsx("span", { className: "skeleton", style: { minWidth: w }, "aria-hidden": "true" });
}
export function Stat({ label, value, sub, accent, loading }) {
    return (_jsxs("div", { className: "stat", children: [_jsx("span", { className: "label", children: label }), _jsx("span", { className: `figure${accent ? ' accent' : ''}`, children: loading ? _jsx(Skeleton, { w: "5ch" }) : value }), sub || loading ? _jsx("span", { className: "sub", children: loading ? _jsx(Skeleton, { w: "12ch" }) : sub }) : null] }));
}
export function AddressLink({ address, full = false }) {
    const d = useSite();
    return (_jsx("a", { href: addressUrl(d.network, address), target: "_blank", rel: "noreferrer", className: "mono break", title: address, children: full ? address : shortAddr(address) }));
}
export function TxLink({ hash }) {
    const d = useSite();
    return (_jsx("a", { href: txUrl(d.network, hash), target: "_blank", rel: "noreferrer", className: "mono", children: shortAddr(hash) }));
}
/** Lit cells for small counts (an epoch, up to 128), a bar beyond. */
export function Cells({ total, done, label }) {
    if (total > 128) {
        const pct = total ? Math.min(100, (done / total) * 100) : 0;
        return (_jsx("div", { className: "bar", role: "meter", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": done, children: _jsx("span", { style: { width: `${pct}%` } }) }));
    }
    return (_jsx("div", { className: "cells", role: "meter", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": done, children: Array.from({ length: total }, (_, i) => _jsx("i", { className: i < done ? 'on' : i === done ? 'next' : '' }, i)) }));
}
export function Notice({ kind = 'info', title, children, action }) {
    return (_jsxs("div", { className: `notice${kind === 'error' ? ' error' : ''}`, role: kind === 'error' ? 'alert' : 'status', children: [title ? _jsx("strong", { children: title }) : null, children ? _jsx("div", { className: "small", style: { marginTop: title ? 4 : 0 }, children: children }) : null, action ? _jsx("div", { className: "row", children: action }) : null] }));
}
export function Empty({ title, children, action }) {
    return (_jsxs("div", { className: "empty", children: [_jsx("h3", { children: title }), children ? _jsx("div", { className: "small", children: children }) : null, action ? _jsx("div", { className: "row", style: { marginTop: 16 }, children: action }) : null] }));
}
export function TxStatus({ state, success }) {
    if (state.phase === 'idle')
        return null;
    const live = (msg) => (_jsx("p", { className: "status-line", role: "status", "aria-live": "polite", children: msg }));
    switch (state.phase) {
        case 'checking':
            return live('Checking against the chain (eth_call simulation and gas estimate)…');
        case 'wallet':
            return (_jsxs("div", { className: "stack", style: { gap: 8 }, children: [live(_jsxs(_Fragment, { children: ["Confirm in your wallet. Check that it shows the same transaction as below.", state.note ? _jsxs(_Fragment, { children: [" ", state.note] }) : null] })), state.preview ? _jsx(TxPreviewBox, { p: state.preview }) : null] }));
        case 'pending':
            return live(_jsxs(_Fragment, { children: ["Sent: ", state.hash ? _jsx(TxLink, { hash: state.hash }) : null, ". Waiting for the block\u2026"] }));
        case 'success':
            return live(_jsxs(_Fragment, { children: [success ?? 'Done.', " ", state.hash ? _jsx(TxLink, { hash: state.hash }) : null] }));
        case 'error':
            return (_jsxs("p", { className: "status-line", role: "alert", children: [_jsx("b", { className: "accent", children: "Not sent." }), " ", state.error, " ", state.hash ? _jsx(TxLink, { hash: state.hash }) : null] }));
    }
}
/** What the wallet is about to sign, shown on the page (no blind signing). */
export function TxPreviewBox({ p }) {
    return (_jsxs("dl", { className: "kv small tx-preview", "aria-label": "Transaction to sign", children: [_jsx("dt", { children: "To" }), _jsxs("dd", { className: "mono break", children: [p.to, " ", _jsxs("span", { className: "muted", children: ["(", p.contract, ")"] })] }), _jsx("dt", { children: "Network" }), _jsxs("dd", { children: [p.network, " (chain id ", p.chainId, ")"] }), _jsx("dt", { children: "Call" }), _jsx("dd", { className: "mono break", children: p.call }), _jsx("dt", { children: "Value" }), _jsx("dd", { children: p.value }), _jsx("dt", { children: "Gas limit" }), _jsx("dd", { children: p.gas }), _jsx("dt", { children: "Data" }), _jsx("dd", { className: "mono break", children: p.data.length > 140 ? _jsxs("details", { children: [_jsxs("summary", { children: [p.data.slice(0, 74), "\u2026 (", (p.data.length - 2) / 2, " bytes)"] }), p.data] }) : p.data })] }));
}
// ---------------------------------------------------------------- dialog (native <dialog>: focus trap and Esc for free)
export function Dialog({ open, onClose, title, children, footer, labelledBy }) {
    const ref = useRef(null);
    useEffect(() => {
        const d = ref.current;
        if (!d)
            return;
        if (open && !d.open)
            d.showModal();
        if (!open && d.open)
            d.close();
    }, [open]);
    const id = labelledBy ?? `dlg-${title.replace(/\W+/g, '-').toLowerCase()}`;
    return (_jsxs("dialog", { ref: ref, className: "modal", "aria-labelledby": id, onClose: onClose, onCancel: onClose, children: [_jsxs("div", { className: "modal-head", children: [_jsx("h2", { id: id, style: { fontSize: 'var(--t-h3)' }, children: title }), _jsx("button", { className: "icon-btn", onClick: onClose, "aria-label": "Close", children: _jsx("svg", { width: "14", height: "14", viewBox: "0 0 14 14", "aria-hidden": "true", children: _jsx("path", { d: "M1 1l12 12M13 1L1 13", stroke: "currentColor", strokeWidth: "1.5" }) }) })] }), _jsx("div", { className: "modal-body", children: children }), footer ? _jsx("div", { className: "modal-foot", children: footer }) : null] }));
}
