import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useMemo, useState } from 'react';
import { useConnection } from 'wagmi';
import { useQueryClient } from '@tanstack/react-query';
import { Web3 } from '../web3/Web3';
import { Link } from '../router';
import { useDeployment } from '../state/deployment';
import { useProtocol } from '../state/protocol';
import { useNow } from '../state/clock';
import { recordQueryKey, useRecord, useTokenMoney, useTokenUri } from '../state/tokens';
import { useTx } from '../state/tx';
import { ArtImage, NoImage, localTokenUri, useLocalImage, terminalTraits } from '../components/TokenArt';
import { parseTokenUri } from '../lib/metadata';
import { parseTokenId } from '../lib/route';
import { AddressLink, Dialog, Empty, Notice, TxStatus } from '../components/ui';
import { ConnectButton } from '../components/wallet';
import { blockUrl } from '../config/networks';
import { formatBits, formatClock, formatEth, formatInt, formatPQ, formatUtc } from '../lib/format';
import { explainError } from '../lib/errors';
import { BURN_DELAY, createdBefore } from '../lib/math';
export function Nft({ idParam }) {
    return (_jsx(Web3, { children: _jsx(NftPage, { idParam: idParam }) }));
}
function NftPage({ idParam }) {
    const parsed = parseTokenId(idParam);
    const valid = parsed !== null;
    const id = parsed ?? 0n;
    const p = useProtocol();
    const d = useDeployment();
    const qc = useQueryClient();
    const { address } = useConnection();
    const now = useNow();
    const rec = useRecord(valid ? id : null, { live: true });
    const uri = useTokenUri(valid ? id : null, !!rec.data && !rec.data.burned);
    const money = useTokenMoney(valid ? [id] : []);
    const isLoading = rec.isLoading;
    const error = rec.error;
    const refetch = () => { void rec.refetch(); void uri.refetch(); };
    const meta = useMemo(() => (uri.data ? parseTokenUri(uri.data) : null), [uri.data]);
    const matches = useMemo(() => (uri.data && rec.data ? uri.data === localTokenUri(rec.data) : null), [uri.data, rec.data]);
    const claimTx = useTx();
    const revealTx = useTx();
    const burnTx = useTx();
    const [confirmBurn, setConfirmBurn] = useState(false);
    const [understood, setUnderstood] = useState(false);
    const [view, setView] = useState('chain');
    const local = useLocalImage(rec.data && !rec.data.burned ? rec.data : undefined);
    const back = _jsx(Link, { to: "/collection", className: "small", children: "\u2190 Collection" });
    if (!valid)
        return _jsx("div", { className: "wrap section", children: _jsx(Empty, { title: "Not an NFT id", action: back, children: "Token ids are whole numbers from 1." }) });
    if (p.data && id > p.data.totalMinted)
        return _jsx("div", { className: "wrap section", children: _jsxs(Empty, { title: `NFT ${formatInt(id)} does not exist yet`, action: back, children: [formatInt(p.data.totalMinted), " have been minted so far."] }) });
    if (error && !rec.data)
        return _jsx("div", { className: "wrap section", children: _jsx(Notice, { kind: "error", title: "Cannot read this NFT.", action: _jsx("button", { className: "btn small", onClick: () => refetch(), children: "Retry" }), children: explainError(error) }) });
    const t = rec.data;
    const mo = money.map.get(id.toString());
    const isOwner = !!t?.owner && !!address && t.owner.toLowerCase() === address.toLowerCase();
    const traits = t ? terminalTraits(t) : null;
    const ready = t && mo;
    const burnWait = mo && mo.readyAt > now ? mo.readyAt - now : 0;
    const reveal = async () => {
        const r = await revealTx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: 'reveal', args: [id] });
        if (r.ok) {
            void qc.invalidateQueries({ queryKey: recordQueryKey(d, id) });
            void qc.invalidateQueries({ queryKey: ['tokenURI', d.chainId, d.collection.address, id.toString()] });
        }
    };
    const claim = async () => {
        const r = await claimTx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: 'claim', args: [id] });
        if (r.ok) {
            qc.setQueryData(money.key, (m) => (m && m.get(id.toString()) ? new Map(m).set(id.toString(), { ...m.get(id.toString()), claimable: 0n }) : m));
            void money.refetch();
        }
    };
    const burn = async () => {
        const r = await burnTx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: 'burn', args: [id] });
        if (r.ok) {
            setConfirmBurn(false);
            if (t)
                qc.setQueryData(recordQueryKey(d, id), { ...t, owner: undefined, exists: false, burned: true });
            void qc.invalidateQueries({ queryKey: recordQueryKey(d, id) });
            void money.refetch();
        }
    };
    return (_jsxs("div", { className: "wrap", children: [_jsxs("div", { className: "page-head", children: [back, _jsxs("h1", { style: { fontSize: 'var(--t-h2)', marginTop: 12 }, children: ["NFT #", formatInt(id)] }), t ? _jsx("p", { children: t.burned ? 'Burned. Its mint record stays readable.' : t.revealed ? (t.fallbackSeed ? 'Revealed with the fallback seed.' : 'Revealed.') : 'Sealed: the seed is not fixed yet.' }) : null] }), _jsxs("div", { className: "split", children: [_jsxs("div", { className: "stack", children: [_jsxs("div", { className: "seg", role: "group", "aria-label": "Image", children: [_jsx("button", { "aria-pressed": view === 'chain', onClick: () => setView('chain'), children: "On-chain image" }), _jsx("button", { "aria-pressed": view === 'terminal', onClick: () => setView('terminal'), disabled: !t, children: "Reference render" })] }), _jsx("div", { className: "art-frame", children: t?.burned ? _jsx(NoImage, { t: t }) : view === 'chain' ? (meta?.image ? _jsx(ArtImage, { src: meta.image, alt: `${meta.name ?? `NFT ${id}`}, image from tokenURI`, eager: true }) : local ? _jsx(ArtImage, { src: local, alt: `NFT ${id}`, eager: true }) : _jsx("span", { className: "skeleton", style: { width: '30%' } })) : local ? _jsx(ArtImage, { src: local, alt: `Reference render of NFT ${id}`, eager: true }) : _jsx("span", { className: "skeleton", style: { width: '30%' } }) }), _jsx("p", { className: "small muted", children: view === 'chain'
                                    ? meta
                                        ? _jsxs(_Fragment, { children: ["Image and metadata returned by the contract (tokenURI). ", matches === true ? 'Byte-identical to the reference renderer run in this browser.' : matches === false ? 'It differs from the reference renderer run in this browser.' : null] })
                                        : 'Reading tokenURI from the contract; shown meanwhile: the reference renderer’s image for this record.'
                                    : 'Rendered in this browser by the Terminal reference renderer (art/terminal) from the on-chain record.' })] }), _jsx("div", { className: "stack-lg", children: isLoading || !t ? (_jsx("div", { className: "panel", children: _jsx("span", { className: "skeleton", style: { width: '60%' } }) })) : (_jsxs(_Fragment, { children: [_jsxs("section", { className: "panel", "aria-labelledby": "rec-h", children: [_jsx("h2", { id: "rec-h", className: "label", style: { fontSize: 'var(--t-label)', fontWeight: 400 }, children: "Record" }), _jsxs("dl", { className: "kv", style: { marginTop: 12 }, children: [_jsx("dt", { children: "Owner" }), _jsxs("dd", { children: [t.owner ? _jsx(AddressLink, { address: t.owner }) : 'none (burned)', isOwner ? _jsx("span", { className: "muted", children: " \u00B7 you" }) : null] }), _jsx("dt", { children: "Level" }), _jsx("dd", { children: formatBits(t.level) }), _jsx("dt", { children: "Epoch" }), _jsxs("dd", { children: [t.epoch, " ", _jsxs("span", { className: "muted", children: ["(NFTs ", formatInt(createdBefore(t.epoch) + 1n), "\u2013", formatInt(createdBefore(t.epoch + 1)), ")"] })] }), _jsx("dt", { children: "Minted" }), _jsx("dd", { children: formatUtc(t.mintedAt) }), _jsx("dt", { children: "Mint block" }), _jsx("dd", { children: _jsx("a", { href: blockUrl(d.network, t.mintBlock), target: "_blank", rel: "noreferrer", children: formatInt(t.mintBlock) }) }), _jsx("dt", { children: "Seed" }), _jsx("dd", { className: t.revealed ? 'mono break' : undefined, children: t.revealed && t.seed ? t.seed : t.revealStatus === 1 ? `not fixed yet; block ${formatInt(t.mintBlock + 1n)} exists, so it can be revealed now` : `not fixed yet; waits for block ${formatInt(t.mintBlock + 1n)}` })] }), !t.revealed && !t.burned ? (_jsxs("div", { className: "stack", style: { marginTop: 16 }, children: [t.revealStatus === 1 ? (_jsxs("div", { className: "row", children: [address ? _jsx("button", { className: "btn ghost", onClick: reveal, disabled: revealTx.busy, children: "Reveal" }) : _jsx(ConnectButton, { compact: true }), _jsx("span", { className: "small muted", children: "Anyone may reveal; the next mints also reveal older NFTs on their own." })] })) : (_jsxs("p", { className: "small muted", children: ["Revealable from block ", formatInt(t.mintBlock + 2n), "."] })), _jsx(TxStatus, { state: revealTx.state, success: "Revealed." })] })) : null] }), traits || (meta?.attributes?.length ?? 0) > 0 ? (_jsxs("section", { className: "panel", "aria-labelledby": "tr-h", children: [_jsx("h2", { id: "tr-h", className: "label", style: { fontSize: 'var(--t-label)', fontWeight: 400 }, children: "Attributes" }), _jsx("dl", { className: "kv", style: { marginTop: 12 }, children: meta?.attributes.map((a) => (_jsx(FragmentKV, { k: a.trait_type, v: String(a.value) }, `c-${a.trait_type}`))) }), traits ? (_jsxs(_Fragment, { children: [_jsx("p", { className: "small muted", style: { marginTop: 16 }, children: "Terminal design traits (from the seed, computed in this browser):" }), _jsx("dl", { className: "kv", style: { marginTop: 8 }, children: Object.entries(traits).map(([k, v]) => _jsx(FragmentKV, { k: k, v: v }, `t-${k}`)) })] })) : null] })) : null, !t.burned ? (_jsxs("section", { className: "panel", "aria-labelledby": "money-h", children: [_jsx("h2", { id: "money-h", className: "label", style: { fontSize: 'var(--t-label)', fontWeight: 400 }, children: "Rent and burn" }), !ready ? (_jsx("p", { className: "small muted", style: { marginTop: 12 }, children: "Reading\u2026" })) : (_jsxs(_Fragment, { children: [_jsxs("dl", { className: "kv", style: { marginTop: 12 }, children: [_jsx("dt", { children: "Claimable rent" }), _jsx("dd", { children: formatEth(mo.claimable) }), _jsx("dt", { children: "Burn mints" }), _jsx("dd", { children: formatPQ(mo.burnReward) }), _jsx("dt", { children: "Burn allowed" }), _jsx("dd", { children: mo.canBurn
                                                                ? 'yes'
                                                                : !mo.hasNext
                                                                    ? 'no: a later NFT must be minted first'
                                                                    : burnWait > 0
                                                                        ? `in ${formatClock(burnWait)} (${BURN_DELAY / 60} min after the mint)`
                                                                        : 'no' })] }), isOwner ? (_jsxs("div", { className: "stack", style: { marginTop: 16 }, children: [_jsxs("div", { className: "row", children: [_jsxs("button", { className: "btn", onClick: claim, disabled: claimTx.busy || mo.claimable === 0n, children: ["Claim ", formatEth(mo.claimable)] }), _jsx("button", { className: "btn danger", onClick: () => { setUnderstood(false); burnTx.reset(); setConfirmBurn(true); }, disabled: !mo.canBurn, children: "Burn\u2026" })] }), _jsx(TxStatus, { state: claimTx.state, success: "Rent sent." }), burnTx.state.phase === 'success' ? _jsx(TxStatus, { state: burnTx.state, success: "Burned." }) : null] })) : !address ? (_jsxs("div", { className: "row", style: { marginTop: 16 }, children: [_jsx(ConnectButton, { compact: true }), _jsx("span", { className: "small muted", children: "The owner can claim and burn." })] })) : null] }))] })) : null] })) })] }), _jsx(Dialog, { open: confirmBurn, onClose: () => !burnTx.busy && setConfirmBurn(false), title: `Burn NFT #${formatInt(id)}?`, footer: _jsxs(_Fragment, { children: [_jsx("button", { className: "btn ghost", onClick: () => setConfirmBurn(false), disabled: burnTx.busy, children: "Keep it" }), _jsxs("button", { className: "btn danger", onClick: burn, disabled: !understood || burnTx.busy, children: ["Burn NFT #", formatInt(id)] })] }), children: _jsxs("div", { className: "stack", children: [_jsx("p", { children: "Burning destroys this NFT. It cannot be undone." }), mo ? (_jsxs("dl", { className: "kv", children: [_jsx("dt", { children: "You receive" }), _jsxs("dd", { children: [formatPQ(mo.burnReward), ", minted by the token contract"] }), _jsx("dt", { children: "Rent paid out" }), _jsx("dd", { children: formatEth(mo.claimable) }), _jsx("dt", { children: "Stops" }), _jsx("dd", { children: "all future rent for this NFT" })] })) : null, _jsx("p", { className: "small muted", children: "The PQ amount shrinks as later epochs fill (values read now; the exact amount is fixed by the block that includes the burn)." }), _jsxs("label", { className: "check", children: [_jsx("input", { type: "checkbox", checked: understood, onChange: (e) => setUnderstood(e.target.checked) }), _jsxs("span", { children: ["I understand that NFT #", formatInt(id), " is destroyed for good."] })] }), _jsx(TxStatus, { state: burnTx.state, success: "Burned." })] }) })] }));
}
function FragmentKV({ k, v }) {
    return (_jsxs(_Fragment, { children: [_jsx("dt", { children: k }), _jsx("dd", { children: v })] }));
}
