import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useConnection, useReadContract } from 'wagmi';
import { Link } from '../router';
import { Web3 } from '../web3/Web3';
import { useProtocol } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { recordQuery, useRecord, useTokenMoney, useTokenUri, warmRecords, recordQueryKey } from '../state/tokens';
import { useOwnedIds, ownedKey } from '../state/owned';
import { useTx } from '../state/tx';
import { ArtImage, NoImage, useLocalImage } from '../components/TokenArt';
import { Empty, Notice, TxStatus } from '../components/ui';
import { ConnectButton } from '../components/wallet';
import { explainError } from '../lib/errors';
import { parseTokenUri } from '../lib/metadata';
import { findCreditApi } from '../lib/creditApi';
import { formatBits, formatEth, formatInt, formatPQ } from '../lib/format';
export function Collection({ tab }) {
    return (_jsx(Web3, { children: _jsx(CollectionPage, { tab: tab }) }));
}
function CollectionPage({ tab }) {
    const p = useProtocol();
    return (_jsxs("div", { className: "wrap", children: [_jsxs("div", { className: "page-head", children: [_jsx("span", { className: "label", children: "Collection" }), _jsx("h1", { style: { fontSize: 'var(--t-h2)', marginTop: 8 }, children: "Every lock broken so far" }), _jsxs("p", { children: [p.data ? _jsxs(_Fragment, { children: [formatInt(p.data.totalMinted), " minted, ", formatInt(p.data.totalBurned), " burned. "] }) : _jsx("span", { className: "skeleton", style: { minWidth: '22ch' } }), "Images are the contract's tokenURI. A new NFT stays sealed until the block after its mint exists; then anyone can reveal it."] })] }), _jsxs("div", { className: "seg", role: "tablist", "aria-label": "Which NFTs", style: { marginBottom: 24 }, children: [_jsx(Link, { to: "/collection", role: "tab", "aria-selected": tab === 'all', className: "plain seg-link", "data-on": tab === 'all', children: "All" }), _jsx(Link, { to: "/collection/mine", role: "tab", "aria-selected": tab === 'mine', className: "plain seg-link", "data-on": tab === 'mine', children: "My NFTs" })] }), tab === 'all' ? _jsx(AllTokens, {}) : _jsx(MyTokens, {})] }));
}
// ---------------------------------------------------------------- virtualised gallery
const GAP = 16;
const MIN_CARD = 200;
const MIN_CARD_MOBILE = 150;
const META_H = 44; // .card .meta height (global.css)
/** Layout of a grid that renders only the rows near the viewport; card size is fixed, so nothing reflows. */
function useGridLayout(count) {
    const ref = useRef(null);
    const [width, setWidth] = useState(0);
    const [range, setRange] = useState([0, 2]);
    const top = useRef(0);
    const min = typeof window !== 'undefined' && window.innerWidth < 560 ? MIN_CARD_MOBILE : MIN_CARD;
    const cols = width ? Math.max(1, Math.floor((width + GAP) / (min + GAP))) : 4;
    const cardW = width ? (width - GAP * (cols - 1)) / cols : min;
    const rowH = Math.round(cardW) + META_H + 2 + GAP;
    const rows = Math.ceil(count / cols);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el)
            return;
        const measure = () => {
            setWidth(el.clientWidth);
            top.current = el.getBoundingClientRect().top + window.scrollY;
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    useEffect(() => {
        let raf = 0;
        const update = () => {
            raf = 0;
            const y = window.scrollY - top.current;
            const overscan = window.innerHeight * 0.75;
            const first = Math.max(0, Math.floor((y - overscan) / rowH));
            const last = Math.min(rows - 1, Math.ceil((y + window.innerHeight + overscan) / rowH));
            setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
        };
        const on = () => {
            if (!raf)
                raf = requestAnimationFrame(update);
        };
        update();
        addEventListener('scroll', on, { passive: true });
        addEventListener('resize', on);
        return () => {
            removeEventListener('scroll', on);
            removeEventListener('resize', on);
            if (raf)
                cancelAnimationFrame(raf);
        };
    }, [rowH, rows]);
    return { ref, cols, cardW, rowH, rows, range };
}
function Gallery({ count, idAt, label }) {
    const d = useDeployment();
    const qc = useQueryClient();
    const g = useGridLayout(count);
    const items = [];
    for (let r = g.range[0]; r <= g.range[1]; r++)
        for (let c = 0; c < g.cols; c++) {
            const i = r * g.cols + c;
            if (i >= count)
                break;
            items.push({ i, id: idAt(i), x: c * (g.cardW + GAP), y: r * g.rowH });
        }
    const key = items.map((x) => x.id).join(',');
    useEffect(() => {
        // cached revealed records from IndexedDB first (instant), then the network for what stays on screen
        const t = setTimeout(() => void warmRecords(qc, d, items.map((x) => x.id)), 50);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    return (_jsx("div", { ref: g.ref, className: "vgrid", role: "list", "aria-label": label, style: { height: Math.max(0, g.rows * g.rowH - GAP) }, children: items.map((x) => (_jsx("div", { role: "listitem", className: "vcell", style: { width: g.cardW, transform: `translate(${x.x}px, ${x.y}px)` }, children: _jsx(Card, { id: x.id }) }, x.id.toString()))) }));
}
/** Fetching starts only after a card has stayed mounted a moment (fast scrolling past does not request anything). */
function useDwell(ms) {
    const [on, setOn] = useState(false);
    useEffect(() => {
        const t = setTimeout(() => setOn(true), ms);
        return () => clearTimeout(t);
    }, [ms]);
    return on;
}
const Card = memo(function Card({ id }) {
    const qc = useQueryClient();
    const d = useDeployment();
    const cached = qc.getQueryData(recordQueryKey(d, id));
    const dwell = useDwell(cached ? 400 : 150);
    const rec = useRecord(id, { enabled: dwell || !!cached });
    const t = rec.data;
    const uriDwell = useDwell(900);
    const uri = useTokenUri(id, uriDwell && !!t && !t.burned);
    const local = useLocalImage(t && !t.burned ? t : undefined);
    const chainImage = useMemo(() => (uri.data ? parseTokenUri(uri.data)?.image : undefined), [uri.data]);
    const src = chainImage ?? local;
    const status = !t ? '' : t.burned ? 'burned' : t.revealed ? formatBits(t.level) : `${formatBits(t.level)} · sealed`;
    return (_jsxs(Link, { to: `/nft/${id}`, className: "card plain", "aria-label": `NFT ${id}${t ? `, ${status}` : ''}`, children: [_jsx("div", { className: "art", children: t?.burned ? _jsx(NoImage, { t: t }) : src ? _jsx(ArtImage, { src: src, alt: "" }) : _jsx("span", { className: "skeleton", style: { width: '40%', height: 12 } }) }), _jsxs("div", { className: "meta", children: [_jsxs("span", { children: ["#", formatInt(id)] }), _jsx("span", { className: "muted", children: t ? status : _jsx("span", { className: "skeleton" }) })] })] }));
});
function AllTokens() {
    const p = useProtocol();
    const total = p.data?.totalMinted;
    if (p.error && !p.data)
        return _jsx(Notice, { kind: "error", title: "Cannot read the collection.", action: _jsx("button", { className: "btn small", onClick: () => p.refetch(), children: "Retry" }), children: explainError(p.error) });
    if (total === 0n)
        return _jsx(Empty, { title: "Nothing minted yet", action: _jsx(Link, { to: "/mine", className: "btn plain", children: "Mine the first lock" }), children: "The first NFT appears here after its mint." });
    if (total === undefined)
        return _jsx(GallerySkeleton, {});
    return (_jsx("section", { "aria-label": "All NFTs, newest first", children: _jsx(Gallery, { count: Number(total), idAt: (i) => total - BigInt(i), label: "All NFTs, newest first" }) }));
}
function GallerySkeleton({ n = 8 }) {
    return (_jsx("div", { className: "gallery", "aria-busy": "true", children: Array.from({ length: n }, (_, i) => (_jsxs("div", { className: "card", children: [_jsx("div", { className: "art", children: _jsx("span", { className: "skeleton", style: { width: '40%', height: 12 } }) }), _jsx("div", { className: "meta", children: _jsx("span", { className: "skeleton" }) })] }, i))) }));
}
// ---------------------------------------------------------------- my NFTs
const PAGE = 24;
function MyTokens() {
    const { address } = useConnection();
    const d = useDeployment();
    const qc = useQueryClient();
    const owned = useOwnedIds(address);
    const all = useMemo(() => [...(owned.data ?? [])].reverse(), [owned.data]);
    const [page, setPage] = useState(0);
    const pages = Math.max(1, Math.ceil(all.length / PAGE));
    const ids = useMemo(() => all.slice(page * PAGE, page * PAGE + PAGE), [all, page]);
    const money = useTokenMoney(ids);
    const claimTx = useTx();
    const revealTx = useTx();
    const recs = useQueries({ queries: ids.map((id) => recordQuery(d, id)) }).map((q) => q.data);
    if (!address)
        return _jsx(Empty, { title: "Connect a wallet to see your NFTs", action: _jsx(ConnectButton, {}), children: "Your NFTs are found from the collection's Transfer events and checked with ownerOf. Nothing is sent." });
    if (owned.isLoading)
        return _jsx(GallerySkeleton, { n: 4 });
    if (owned.error && !owned.data)
        return _jsx(Notice, { kind: "error", title: "Cannot read ownership.", action: _jsx("button", { className: "btn small", onClick: () => owned.refetch(), children: "Retry" }), children: explainError(owned.error) });
    if (!all.length)
        return (_jsxs("div", { className: "stack-lg", children: [_jsx(CreditLine, {}), _jsxs(Empty, { title: "No NFTs in this wallet", action: _jsx(Link, { to: "/mine", className: "btn plain", children: "Mine one" }), children: ["This address owns no PQuantum NFT on ", d.network.name, "."] })] }));
    const claimIds = ids.filter((id) => (money.map.get(id.toString())?.claimable ?? 0n) > 0n);
    const totalClaim = claimIds.reduce((s, id) => s + (money.map.get(id.toString())?.claimable ?? 0n), 0n);
    const revealIds = recs.filter((t) => !!t && t.revealStatus === 1).map((t) => t.id);
    return (_jsxs("section", { "aria-label": "My NFTs", className: "stack-lg", children: [_jsx(CreditLine, {}), _jsxs("div", { className: "panel", children: [_jsxs("div", { className: "panel-head", children: [_jsxs("span", { className: "label", children: [formatInt(all.length), " NFT", all.length === 1 ? '' : 's', owned.isFetching ? ' · updating' : ''] }), _jsxs("span", { className: "small muted", children: ["Rent claimable on this page: ", formatEth(totalClaim)] })] }), _jsxs("div", { className: "toolbar", children: [_jsx("button", { className: "btn", disabled: claimIds.length === 0 || claimTx.busy, onClick: async () => {
                                    const r = await claimTx.run(claimIds.length === 1
                                        ? { chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: 'claim', args: [claimIds[0]] }
                                        : { chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: 'claimMany', args: [claimIds] });
                                    if (r.ok) {
                                        // optimistic: the claimed rent is now zero; the next read confirms
                                        qc.setQueryData(money.key, (m) => {
                                            if (!m)
                                                return m;
                                            const n = new Map(m);
                                            for (const id of claimIds) {
                                                const v = n.get(id.toString());
                                                if (v)
                                                    n.set(id.toString(), { ...v, claimable: 0n });
                                            }
                                            return n;
                                        });
                                        void money.refetch();
                                    }
                                }, children: claimTx.busy ? 'Claiming…' : claimIds.length > 1 ? `Claim rent of ${claimIds.length} NFTs` : 'Claim rent' }), _jsx("button", { className: "btn ghost", disabled: revealIds.length === 0 || revealTx.busy, onClick: async () => {
                                    const r = await revealTx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: 'revealMany', args: [revealIds] });
                                    if (r.ok)
                                        for (const id of revealIds)
                                            void qc.invalidateQueries({ queryKey: recordQueryKey(d, id) });
                                }, children: revealTx.busy ? 'Revealing…' : `Reveal ${revealIds.length || ''} sealed` })] }), _jsx(TxStatus, { state: claimTx.state, success: "Rent sent to the owner." }), _jsx(TxStatus, { state: revealTx.state, success: "Revealed." }), claimIds.length === 0 ? _jsx("p", { className: "small muted", style: { marginTop: 12 }, children: "Rent starts once the epoch after an NFT's epoch begins; nothing is claimable on this page yet." }) : null] }), _jsx("div", { className: "table-wrap", children: _jsxs("table", { className: "table stackable", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { scope: "col", children: "NFT" }), _jsx("th", { scope: "col", children: "Level" }), _jsx("th", { scope: "col", children: "Epoch" }), _jsx("th", { scope: "col", children: "Rent" }), _jsx("th", { scope: "col", children: "Burn gives" }), _jsx("th", { scope: "col", children: _jsx("span", { className: "sr-only", children: "Open" }) })] }) }), _jsx("tbody", { children: ids.map((id) => _jsx(OwnedRow, { id: id, mo: money.map.get(id.toString()) }, id.toString())) })] }) }), pages > 1 ? (_jsxs("nav", { className: "row", "aria-label": "Pages", children: [_jsx("button", { className: "btn ghost small", disabled: page === 0, onClick: () => setPage((x) => x - 1), children: "Newer" }), _jsxs("span", { className: "small muted", children: ["Page ", page + 1, " of ", pages] }), _jsx("button", { className: "btn ghost small", disabled: page + 1 >= pages, onClick: () => setPage((x) => x + 1), children: "Older" })] })) : null, _jsx("p", { className: "small muted", children: "Found from the collection's Transfer events (cached in this browser) and checked with ownerOf; cross-checked against balanceOf." })] }));
}
function OwnedRow({ id, mo }) {
    const r = useRecord(id);
    const t = r.data;
    return (_jsxs("tr", { children: [_jsxs("td", { "data-label": "NFT", children: ["#", formatInt(id), " ", t && !t.revealed ? _jsx("span", { className: "muted", children: "\u00B7 sealed" }) : null] }), _jsx("td", { "data-label": "Level", children: t ? formatBits(t.level) : '…' }), _jsx("td", { "data-label": "Epoch", children: t ? t.epoch : '…' }), _jsx("td", { "data-label": "Rent", children: mo ? formatEth(mo.claimable) : '…' }), _jsx("td", { "data-label": "Burn gives", children: mo ? formatPQ(mo.burnReward) : '…' }), _jsx("td", { className: "actions", children: _jsx(Link, { to: `/nft/${id}`, className: "btn ghost small plain", children: "Open" }) })] }));
}
/** "Withdraw credited ETH": shown when the collection has a pull-payment ledger (ABI-detected) and a balance. */
function CreditLine() {
    const d = useDeployment();
    const { address } = useConnection();
    const api = useMemo(() => findCreditApi(d.collection.abi), [d]);
    const credit = useReadContract({
        address: d.collection.address,
        abi: d.collection.abi,
        functionName: api?.view ?? 'balanceOf',
        args: address ? [address] : undefined,
        chainId: d.chainId,
        query: { enabled: !!api && !!address, refetchInterval: 60_000 },
    });
    const tx = useTx();
    const qc = useQueryClient();
    const amount = credit.data ?? 0n;
    if (!api || !address || amount === 0n)
        return null;
    return (_jsxs("div", { className: "panel", children: [_jsxs("div", { className: "panel-head", children: [_jsx("span", { className: "label", children: "Credited ETH" }), _jsx("span", { className: "small muted", children: "rent that could not be paid out directly" })] }), _jsxs("div", { className: "row", children: [_jsx("span", { children: formatEth(amount) }), _jsx("button", { className: "btn", disabled: tx.busy, onClick: async () => {
                            const r = await tx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: api.withdraw });
                            if (r.ok)
                                void credit.refetch();
                            void qc.invalidateQueries({ queryKey: ownedKey(d, address) });
                        }, children: tx.busy ? 'Withdrawing…' : 'Withdraw credited ETH' })] }), _jsx(TxStatus, { state: tx.state, success: "Withdrawn." })] }));
}
