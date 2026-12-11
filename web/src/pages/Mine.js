import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from 'react';
import { Web3 } from '../web3/Web3';
import { useConfig, useConnection, useReadContracts } from 'wagmi';
import { getPublicClient } from 'wagmi/actions';
import { encodeFunctionData, getAddress, isAddress } from 'viem';
import { chooseLevel, nextSerial, remainingWork } from 'pq-miner';
import { useLive } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { ensureMiner, useMiner } from '../state/miner';
import { useTx } from '../state/tx';
import { useNow } from '../state/clock';
import * as M from '../lib/math';
import { formatBits, formatClock, formatDuration, formatEth, formatInt, formatRate, formatUtc, formatWorkLog2, shortHex, unitsAsBits, shortAddr } from '../lib/format';
import { explainError } from '../lib/errors';
import { AddressLink, Cells, Empty, Notice, Stat, TxLink, TxStatus } from '../components/ui';
import { ConnectButton } from '../components/wallet';
// Development only: `import.meta.env.DEV` is the literal `false` in production builds, so the bundler removes the
// "mine for address" field and its state entirely (checked by a test on the built files).
const DEV = import.meta.env.DEV;
export function Mine() {
    useEffect(() => ensureMiner(), []);
    return (_jsx(Web3, { children: _jsx(MinePage, {}) }));
}
function MinePage() {
    const { address } = useConnection();
    const [devMiner, setDevMiner] = useState('');
    const devValid = DEV && isAddress(devMiner.trim());
    const miner = devValid ? getAddress(devMiner.trim()) : address;
    return (_jsxs("div", { className: "wrap", children: [_jsxs("div", { className: "page-head", children: [_jsx("span", { className: "label", children: "Mine" }), _jsx("h1", { style: { fontSize: 'var(--t-h2)', marginTop: 8 }, children: "Break a lock in this browser" }), _jsx("p", { children: "Each lock is derived from the address that will send the mint, so mining needs that address first. Solving needs no signature; only the mint is a transaction." })] }), _jsx(LevelPanel, {}), _jsxs("div", { className: "split", style: { marginTop: 32 }, children: [_jsxs("div", { className: "stack-lg", children: [_jsx(NewJobPanel, { miner: miner }), _jsx(JobsPanel, { miner: miner }), _jsx(SolutionsPanel, { miner: miner })] }), _jsxs("div", { className: "stack-lg", children: [_jsx(DevicePanel, {}), DEV ? (_jsxs("div", { className: "panel", children: [_jsx("span", { className: "label", children: "Development only" }), _jsxs("div", { className: "field", style: { marginTop: 12 }, children: [_jsx("label", { htmlFor: "devminer", children: "Mine for address (no wallet)" }), _jsx("input", { id: "devminer", className: "input mono", value: devMiner, onChange: (e) => setDevMiner(e.target.value), placeholder: "0x\u2026", spellCheck: false, autoComplete: "off" }), _jsx("span", { className: "hint", children: devMiner && !devValid ? 'Not a valid address.' : 'Shown in `npm run dev` only. Locks are bound to this address.' })] })] })) : null] })] })] }));
}
// ---------------------------------------------------------------- level, price, epoch
function LevelPanel() {
    const { data, live, error, refetch } = useLive();
    const d = useDeployment();
    if (error && !data) {
        return _jsx(Notice, { kind: "error", title: "Cannot read the collection.", action: _jsx("button", { className: "btn small", onClick: () => refetch(), children: "Retry" }), children: explainError(error) });
    }
    const loading = !data || !live;
    const mismatch = data && live && Math.abs(live.units - data.currentLevelAtRead) > 30 && Math.abs(live.t - (data.blockTimestamp ?? live.t)) < 20;
    return (_jsxs("section", { "aria-labelledby": "lvl-h", children: [_jsx("h2", { id: "lvl-h", className: "sr-only", children: "Current requirements" }), _jsxs("div", { className: "stats", children: [_jsx(Stat, { label: "Required level", accent: true, loading: loading, value: live ? formatBits(live.required) : '', sub: live ? _jsxs(_Fragment, { children: ["controller ", unitsAsBits(live.units), " bits \u00B7 floor ", formatBits(live.floor)] }) : null }), _jsx(Stat, { label: "Next drop", loading: loading, value: live ? (Number.isFinite(live.nextDropIn) ? formatClock(live.nextDropIn) : 'at floor') : '', sub: live ? (Number.isFinite(live.nextDropIn) ? _jsxs(_Fragment, { children: ["to ", formatBits(live.required - 1), " if nobody mints"] }) : live.floor <= live.state.startBits ? _jsxs(_Fragment, { children: [formatBits(live.state.startBits), " is the lowest level there is"] }) : _jsx(_Fragment, { children: "relief below the floor after 60 min idle" })) : null }), _jsx(Stat, { label: "Mint price", loading: loading, value: live ? formatEth(live.price) : '', sub: live ? _jsxs(_Fragment, { children: ["next epoch ", formatEth(live.nextEpochPrice)] }) : null }), _jsx(Stat, { label: "Epoch", loading: loading, value: live ? String(live.epoch.epoch) : '', sub: live ? _jsxs(_Fragment, { children: [formatInt(live.epoch.left), " mints left in it"] }) : null })] }), live && data ? (_jsxs("div", { className: "panel flat", style: { marginTop: 16 }, children: [_jsxs("div", { className: "panel-head", children: [_jsxs("span", { className: "label", children: ["Epoch ", live.epoch.epoch, " \u00B7 NFTs ", formatInt(live.epoch.firstId), "\u2013", formatInt(live.epoch.lastId)] }), _jsxs("span", { className: "small muted", children: ["next epoch: floor ", formatBits(live.nextFloor), ", price ", formatEth(live.nextEpochPrice)] })] }), _jsx(Cells, { total: Number(live.epoch.size), done: Number(live.epoch.mintedInEpoch), label: `Epoch ${live.epoch.epoch}: ${live.epoch.mintedInEpoch} of ${live.epoch.size} minted` }), _jsxs("p", { className: "small muted", style: { marginTop: 12 }, children: ["Every mint raises the level by 0.25 bit; it falls by 0.25 bit per minute while nobody mints, down to the floor of the epoch (", formatBits(live.floor), "). After 60 minutes without a mint the floor itself relaxes by up to 2 bits. Last mint ", formatDuration(live.idle), " ago.", !live.started ? _jsxs(_Fragment, { children: [" Minting opens at ", formatUtc(data.mintStart), "."] }) : null, !data.launched && live.gateLeft <= 1n && live.gateLeft > 0n ? _jsxs(_Fragment, { children: [" The next mint is mint ", formatInt(d.tradingOpensAt), "; after it anyone can open the pool on the Token page."] }) : null] }), mismatch ? _jsxs("p", { className: "small", role: "status", children: ["The local clock and the chain disagree; the contract's own value is ", unitsAsBits(data.currentLevelAtRead), " bits."] }) : null] })) : null] }));
}
// ---------------------------------------------------------------- device and engine
function DevicePanel() {
    const m = useMiner();
    const gpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
    const busy = m.jobs.some((j) => j.status === 'searching' || j.status === 'solving');
    const [err, setErr] = useState('');
    return (_jsxs("section", { className: "panel", "aria-labelledby": "dev-h", children: [_jsxs("div", { className: "panel-head", children: [_jsx("h2", { id: "dev-h", style: { fontSize: 'var(--t-h3)' }, children: "This device" }), _jsxs("span", { className: "small muted", children: [m.maxThreads, " threads \u00B7 WebGPU ", gpu ? 'available' : 'not available'] })] }), _jsxs("div", { className: "stack", children: [_jsxs("div", { className: "field", children: [_jsx("span", { id: "eng-l", className: "label", children: "Engine" }), _jsx("div", { className: "seg", role: "group", "aria-labelledby": "eng-l", children: ['auto', 'wasm', 'js'].map((e) => (_jsx("button", { "aria-pressed": m.prefs.engine === e, onClick: () => m.setPrefs({ ...m.prefs, engine: e }), children: e === 'auto' ? 'Auto' : e === 'wasm' ? 'WASM' : 'JS' }, e))) }), _jsx("span", { className: "hint", children: "Auto uses WebAssembly workers on every thread, and adds the GPU (WebGPU) from 62 bits after a cross-check. JS is a slow reference engine. Changing it pauses and resumes running jobs." })] }), _jsxs("div", { className: "field", children: [_jsxs("label", { htmlFor: "threads", children: ["Threads: ", m.prefs.threads, " of ", m.maxThreads] }), _jsx("input", { id: "threads", type: "range", min: 1, max: m.maxThreads, value: m.prefs.threads, onChange: (e) => m.setPrefs({ ...m.prefs, threads: Number(e.target.value) }), style: { accentColor: 'var(--paper)' } })] }), _jsxs("div", { children: [_jsx("span", { className: "label", children: "Measured speed (WASM)" }), m.benchmark ? (_jsxs("dl", { className: "kv", style: { marginTop: 8 }, children: [_jsx("dt", { children: "40\u201364 bits" }), _jsx("dd", { children: formatRate(m.benchmark.rates[2]) }), _jsx("dt", { children: "65\u201396 bits" }), _jsx("dd", { children: formatRate(m.benchmark.rates[3]) }), _jsx("dt", { children: "97\u2013128 bits" }), _jsx("dd", { children: formatRate(m.benchmark.rates[4]) })] })) : (_jsx("p", { className: "small muted", style: { marginTop: 8 }, children: "Not measured yet. Time estimates need a short local benchmark (about 8 s, nothing leaves this device)." })), m.benchmark ? _jsxs("p", { className: "small muted", style: { marginTop: 8 }, children: [m.benchmark.threads, " threads, ", new Date(m.benchmark.at).toLocaleString(), "."] }) : null, _jsxs("div", { className: "row", style: { marginTop: 12 }, children: [_jsx("button", { className: "btn ghost small", disabled: m.benchmarking || busy, onClick: () => { setErr(''); m.runBenchmark().catch((e) => setErr(String(e?.message ?? e))); }, children: m.benchmarking ? 'Measuring…' : m.benchmark ? 'Measure again' : 'Measure this device' }), busy ? _jsx("span", { className: "small muted", children: "Pause mining to measure." }) : null] }), err ? _jsx("p", { className: "small", role: "alert", children: err }) : null] })] })] }));
}
// ---------------------------------------------------------------- new job
function NewJobPanel({ miner }) {
    const d = useDeployment();
    const { data, live } = useLive();
    const m = useMiner();
    const config = useConfig();
    const [choice, setChoice] = useState(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const options = useMemo(() => {
        if (!live)
            return [];
        const out = [];
        for (let b = Math.max(M.MIN_BITS, live.required); b <= Math.min(M.MAX_BITS, live.required + 6); b++)
            out.push(b);
        if (!out.includes(live.nextFloor) && live.nextFloor <= M.MAX_BITS)
            out.push(live.nextFloor);
        return out.sort((a, b) => a - b);
    }, [live]);
    const suggestion = useMemo(() => {
        if (!live || !data)
            return null;
        const rate = m.rateFor(live.required);
        return chooseLevel({
            requiredBits: live.required,
            epoch: live.epoch.epoch,
            startBits: data.startBits,
            expectedSeconds: rate ? (b) => M.expectedOps(b) / (m.rateFor(b) ?? rate) : undefined,
            epochEndsInSeconds: Number(live.epoch.left) * 60,
        });
    }, [live, data, m]);
    const level = choice ?? suggestion?.level ?? live?.required ?? null;
    const start = async () => {
        if (!miner || level == null)
            return;
        setBusy(true);
        setErr('');
        try {
            const client = m.client;
            if (!client)
                throw new Error('The miner is not ready yet.');
            const pc = getPublicClient(config, { chainId: d.chainId });
            if (!pc)
                throw new Error('No RPC client.');
            const taken = client.takenSerials({ chainId: d.chainId, collection: d.collection.address, miner });
            const serial = await nextSerial((s) => pc.readContract({ address: d.collection.address, abi: d.collection.abi, functionName: 'serialUsed', args: [miner, s] }), taken);
            await client.addJob({ chainId: d.chainId, collection: d.collection.address, miner, level, serial });
            m.refresh();
        }
        catch (e) {
            setErr(explainError(e));
        }
        finally {
            setBusy(false);
        }
    };
    return (_jsxs("section", { className: "panel", "aria-labelledby": "new-h", children: [_jsxs("div", { className: "panel-head", children: [_jsx("h2", { id: "new-h", style: { fontSize: 'var(--t-h3)' }, children: "New lock" }), miner ? _jsxs("span", { className: "small muted", children: ["for ", _jsx(AddressLink, { address: miner })] }) : null] }), !miner ? (_jsx(Empty, { title: "Connect a wallet to mine", action: _jsx(ConnectButton, {}), children: "The lock is derived from the address that will send the mint transaction. Connect the wallet you will mint from." })) : !live ? (_jsx("p", { className: "small muted", children: "Reading the required level\u2026" })) : (_jsxs("div", { className: "stack", children: [_jsxs("fieldset", { style: { border: 0, padding: 0, margin: 0 }, children: [_jsx("legend", { className: "label", style: { marginBottom: 8 }, children: "Level" }), _jsx("div", { className: "table-wrap", children: _jsxs("table", { className: "table", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { scope: "col", children: "Bits" }), _jsx("th", { scope: "col", children: "Work" }), _jsx("th", { scope: "col", children: "Expected" }), _jsx("th", { scope: "col", children: "9 in 10 within" })] }) }), _jsx("tbody", { children: options.map((b) => {
                                                const rate = m.rateFor(b);
                                                const exp = rate ? M.expectedOps(b) / rate : null;
                                                const accepted = M.levelAccepted(b, live.units);
                                                return (_jsxs("tr", { "aria-selected": b === level, children: [_jsx("td", { children: _jsxs("label", { className: "check", style: { alignItems: 'center' }, children: [_jsx("input", { type: "radio", name: "level", value: b, "aria-label": `${b} bits`, checked: b === level, onChange: () => setChoice(b) }), _jsxs("span", { children: [formatBits(b), b === live.required ? _jsx("span", { className: "muted", children: " \u00B7 required" }) : null, b === live.nextFloor && b > live.required + 6 ? _jsx("span", { className: "muted", children: " \u00B7 next floor" }) : null, !accepted ? _jsx("span", { className: "muted", children: " \u00B7 not yet" }) : null] })] }) }), _jsx("td", { className: "muted", children: formatWorkLog2(M.expectedOps(b)) }), _jsx("td", { children: exp != null ? formatDuration(exp) : '–' }), _jsx("td", { className: "muted", children: exp != null ? formatDuration(exp * M.P90_FACTOR) : '–' })] }, b));
                                            }) })] }) })] }), _jsxs("p", { className: "small muted", children: [suggestion ? _jsxs(_Fragment, { children: ["Suggested: ", formatBits(suggestion.level), " (", suggestion.reason, "). "] }) : null, "A lock is accepted whenever the level is at or below its size, now or later; a larger lock than required is accepted too. Times are estimates from this device's speed: rho has no fixed finish, so a lock can take several times the expected time.", !m.benchmark ? ' Measure this device for estimates.' : ''] }), _jsxs("div", { className: "row", children: [_jsx("button", { className: "btn mobile-block", onClick: start, disabled: busy || !m.ready || level == null, children: busy ? 'Adding…' : `Mine a ${level}-bit lock` }), !m.ready ? _jsx("span", { className: "small muted", children: m.initError ? `Miner failed to start: ${m.initError}` : 'Starting the miner…' }) : null] }), err ? _jsx("p", { className: "status-line", role: "alert", children: err }) : null] }))] }));
}
// ---------------------------------------------------------------- jobs
const STATUS_LABEL = { queued: 'queued', searching: 'finding curve', solving: 'solving', paused: 'paused', solved: 'solved', error: 'error' };
function JobsPanel({ miner }) {
    const d = useDeployment();
    const m = useMiner();
    const jobs = m.jobs.filter((j) => j.params.chainId === String(d.chainId) && j.params.collection === d.collection.address.toLowerCase() && j.status !== 'solved');
    const other = jobs.filter((j) => miner && j.params.miner !== miner.toLowerCase()).length;
    return (_jsxs("section", { "aria-labelledby": "jobs-h", children: [_jsxs("div", { className: "section-head", style: { marginBottom: 12 }, children: [_jsx("h2", { id: "jobs-h", style: { fontSize: 'var(--t-h3)' }, children: "Jobs" }), _jsx("span", { className: "small muted", children: jobs.length ? `${jobs.length} on this device` : '' })] }), jobs.length === 0 ? (_jsx(Empty, { title: "No jobs", children: "Start a lock above. Jobs run one at a time, keep running while you browse this site, and resume after a reload." })) : (_jsxs("div", { className: "stack", children: [jobs.map((j) => _jsx(JobRow, { job: j }, j.id)), other ? _jsxs("p", { className: "small muted", children: [other, " job(s) belong to another address."] }) : null] }))] }));
}
function JobRow({ job }) {
    const m = useMiner();
    const p = m.progress[job.id];
    const eng = m.engines[job.id];
    const err = job.error ?? m.errors[job.id];
    const [pending, setPending] = useState(false);
    const act = (f) => async () => {
        setPending(true);
        try {
            await f();
        }
        finally {
            setPending(false);
            m.refresh();
        }
    };
    const solve = p && p.phase === 'solve' && job.status === 'solving' ? p : null;
    const search = p && p.phase === 'search' && job.status === 'searching' ? p : null;
    const expected = M.expectedOps(job.params.level);
    const savedOps = job.rho?.ops ?? 0;
    const rem = !solve && savedOps ? remainingWork(savedOps, expected) : null;
    const rate = m.rateFor(job.params.level);
    return (_jsxs("article", { className: "panel", "aria-label": `Job: ${job.params.level}-bit lock, serial ${job.params.serial}`, children: [_jsxs("div", { className: "panel-head", children: [_jsxs("span", { children: [_jsx("b", { children: formatBits(job.params.level) }), " ", _jsxs("span", { className: "muted small", children: ["serial ", job.params.serial, " \u00B7 ", shortAddr(job.params.miner)] })] }), _jsxs("span", { className: `tag${job.status === 'solving' || job.status === 'searching' ? ' on' : ''}`, children: [job.status === 'solving' || job.status === 'searching' ? _jsx("span", { className: "dot", "aria-hidden": "true" }) : null, STATUS_LABEL[job.status]] })] }), solve ? (_jsxs("dl", { className: "kv small", children: [_jsx("dt", { children: "Speed" }), _jsxs("dd", { children: [formatRate(solve.rate), " \u00B7 ", solve.engine.toUpperCase()] }), _jsx("dt", { children: "Work done" }), _jsxs("dd", { children: [formatWorkLog2(solve.ops), " of about ", formatWorkLog2(solve.expected), " expected (", Math.round(solve.fraction * 100), " %)"] }), _jsx("dt", { children: "Expected remaining" }), _jsxs("dd", { children: [formatDuration(solve.etaSeconds), " ", _jsxs("span", { className: "muted", children: ["(9 in 10 within ", formatDuration(solve.etaP90Seconds), ")"] })] })] })) : search ? (_jsxs("dl", { className: "kv small", children: [_jsx("dt", { children: "Curve search" }), _jsxs("dd", { children: ["counter ", search.counter, ", ", search.tried, " tried (about ", Math.round(search.expectedTried ?? 0), " expected)"] }), _jsx("dt", { children: "Next" }), _jsx("dd", { children: "solve k\u00B7G = P on the prime-order curve" })] })) : (_jsxs("p", { className: "small muted", children: [job.status === 'queued' ? 'Waiting for the job ahead of it.' : null, job.status === 'paused' ? 'Paused; progress is saved on this device.' : null, job.status === 'error' ? `Stopped: ${err ?? 'unknown error'}.` : null, ' ', rem && rate ? _jsxs(_Fragment, { children: ["Saved work ", formatWorkLog2(savedOps), "; expected remaining about ", formatDuration(rem.mean / rate), "."] }) : null] })), eng?.reason || eng?.fallback ? _jsxs("p", { className: "small muted", style: { marginTop: 8 }, children: ["Engine: ", eng.engine.toUpperCase(), eng.reason ? ` (${eng.reason})` : ''] }) : null, _jsxs("div", { className: "row", style: { marginTop: 12 }, children: [job.status === 'queued' || job.status === 'searching' || job.status === 'solving' ? (_jsx("button", { className: "btn ghost small", disabled: pending, onClick: act(() => m.client.pause(job.id)), children: "Pause" })) : null, job.status === 'paused' || job.status === 'error' ? (_jsx("button", { className: "btn small", disabled: pending, onClick: act(() => m.client.resume(job.id)), children: "Resume" })) : null, _jsx("button", { className: "btn ghost small", disabled: pending, onClick: act(async () => { if (confirm('Remove this job and its saved progress? A finished solution is kept.'))
                            await m.client.remove(job.id); }), children: "Remove" })] })] }));
}
// ---------------------------------------------------------------- solutions
function SolutionsPanel(_) {
    const d = useDeployment();
    const m = useMiner();
    const { live } = useLive();
    const sols = m.solutions
        .filter((s) => s.chainId === String(d.chainId) && s.collection.toLowerCase() === d.collection.address.toLowerCase())
        .sort((a, b) => b.createdAt - a.createdAt);
    const used = useReadContracts({
        allowFailure: true,
        contracts: sols.map((s) => ({ address: d.collection.address, abi: d.collection.abi, chainId: d.chainId, functionName: 'serialUsed', args: [s.miner, BigInt(s.serial)] })),
        query: { enabled: sols.length > 0, refetchInterval: 12_000 },
    });
    return (_jsxs("section", { "aria-labelledby": "sol-h", children: [_jsxs("div", { className: "section-head", style: { marginBottom: 12 }, children: [_jsx("h2", { id: "sol-h", style: { fontSize: 'var(--t-h3)' }, children: "Solved locks" }), _jsx("span", { className: "small muted", children: sols.length ? `${sols.length} on this device` : '' })] }), sols.length === 0 ? (_jsx(Empty, { title: "No solved locks yet", children: "A solved lock appears here with its mint button. Solutions are stored in this browser and never expire." })) : (_jsx("div", { className: "stack", children: sols.map((s, i) => (_jsx(SolutionRow, { s: s, units: live?.units, serialUsed: used.data?.[i]?.status === 'success' ? used.data[i].result : undefined }, s.id))) }))] }));
}
function SolutionRow({ s, units, serialUsed }) {
    const d = useDeployment();
    const m = useMiner();
    const { data, live } = useLive();
    const now = useNow();
    const { address } = useConnection();
    const tx = useTx();
    const config = useConfig();
    const [show, setShow] = useState(false);
    const bound = s.miner.toLowerCase();
    const isMine = !!address && address.toLowerCase() === bound;
    const status = serialUsed ? 'used' : units == null ? 'unknown' : M.levelAccepted(s.level, units) ? 'ready' : 'wait';
    const waitUntil = status === 'wait' && live ? M.acceptedAt(s.level, live.state, live.epoch.epoch, live.t) : null;
    const minted = s.submitted || (serialUsed && !!s.txHash);
    const mint = async () => {
        if (!address)
            return;
        const args = [s.level, BigInt(s.serial), BigInt(s.counter), BigInt(s.n), BigInt(s.k)];
        // The calldata the miner produced must be exactly the ABI encoding of these arguments.
        const encoded = encodeFunctionData({ abi: d.collection.abi, functionName: 'mint', args });
        if (encoded.toLowerCase() !== s.calldata.toLowerCase()) {
            alert('The stored calldata does not match its fields. Not sending.');
            return;
        }
        let price = 0n;
        const r = await tx.run({
            chainId: d.chainId,
            address: d.collection.address,
            abi: d.collection.abi,
            functionName: 'mint',
            args,
            get value() { return price; },
            preflight: async () => {
                if (address.toLowerCase() !== bound)
                    throw new Error(`This lock is bound to ${shortAddr(s.miner)}. Switch to that account in your wallet.`);
                const pc = getPublicClient(config, { chainId: d.chainId });
                const [lvl, p, used, tm] = await pc.multicall({
                    allowFailure: false,
                    contracts: [
                        { address: d.collection.address, abi: d.collection.abi, functionName: 'currentLevel' },
                        { address: d.collection.address, abi: d.collection.abi, functionName: 'mintPrice' },
                        { address: d.collection.address, abi: d.collection.abi, functionName: 'serialUsed', args: [address, BigInt(s.serial)] },
                        { address: d.collection.address, abi: d.collection.abi, functionName: 'totalMinted' },
                    ],
                });
                if (used)
                    throw new Error('This lock was already minted from this address.');
                if (!M.levelAccepted(s.level, Number(lvl)))
                    throw new Error(`The required level is ${unitsAsBits(Number(lvl))} bits right now, above this ${s.level}-bit lock. It is kept and becomes valid as the level falls.`);
                price = p;
                return { totalMinted: tm };
            },
            gasPolicy: (estimate) => {
                const gas = M.mintGasLimit(estimate);
                return { gas, note: `Price ${formatEth(price)}. Gas limit ${formatInt(gas)} (node estimate ${formatInt(estimate)} + 50 %; unused gas is refunded).` };
            },
        });
        if (r.ok && r.hash)
            await m.client?.markSubmitted(s.id, { txHash: r.hash });
        m.refresh();
    };
    return (_jsxs("article", { className: "panel", "aria-label": `Solved ${s.level}-bit lock, serial ${s.serial}`, children: [_jsxs("div", { className: "panel-head", children: [_jsxs("span", { children: [_jsx("b", { children: formatBits(s.level) }), " ", _jsxs("span", { className: "muted small", children: ["serial ", s.serial, " \u00B7 bound to ", shortAddr(s.miner)] })] }), _jsx("span", { className: `tag${status === 'ready' && !minted ? ' on' : ''}`, children: minted ? 'minted' : status === 'used' ? 'serial used' : status === 'ready' ? 'ready to mint' : status === 'wait' ? 'waiting for level' : 'checking' })] }), _jsxs("p", { className: "small muted", children: ["Solved in ", formatDuration(s.elapsedMs / 1000), " with ", formatWorkLog2(s.ops), " curve operations. k = ", _jsx("span", { className: "mono", children: shortHex(s.k) }), status === 'wait' && waitUntil != null ? (Number.isFinite(waitUntil) ? _jsxs(_Fragment, { children: [" \u00B7 accepted in about ", formatClock(waitUntil - now), " if nobody mints first."] }) : _jsx(_Fragment, { children: " \u00B7 below what this epoch accepts; it will not become valid unless the rules allow lower levels." })) : null] }), s.txHash ? _jsxs("p", { className: "small", style: { marginTop: 8 }, children: ["Mint transaction: ", _jsx(TxLink, { hash: s.txHash })] }) : null, !minted && status !== 'used' ? (_jsxs("div", { className: "stack", style: { marginTop: 12 }, children: [!address ? (_jsxs("div", { className: "row", children: [_jsx(ConnectButton, { compact: true }), _jsxs("span", { className: "small muted", children: ["Connect ", shortAddr(s.miner), " to mint."] })] })) : !isMine ? (_jsxs("p", { className: "small", children: ["This lock is bound to ", _jsx(AddressLink, { address: s.miner }), ". Only that account can mint it; switch accounts in your wallet."] })) : (_jsx("div", { className: "row", children: _jsx("button", { className: "btn", onClick: mint, disabled: tx.busy || status !== 'ready' || !data, children: tx.busy ? (tx.state.phase === 'checking' ? 'Checking…' : tx.state.phase === 'wallet' ? 'Confirm in wallet…' : 'Minting…') : `Mint for ${live ? formatEth(live.price) : '…'}` }) })), _jsx(TxStatus, { state: tx.state, success: _jsx(_Fragment, { children: "Minted. It appears in the collection within a block." }) })] })) : null, status === 'used' && !s.txHash ? _jsx("p", { className: "small muted", style: { marginTop: 8 }, children: "This serial was used on chain (minted from another device or tab)." }) : null, _jsxs("div", { className: "row", style: { marginTop: 12 }, children: [_jsxs("button", { className: "btn ghost small", "aria-expanded": show, onClick: () => setShow((x) => !x), children: [show ? 'Hide' : 'Show', " details"] }), minted || status === 'used' ? (_jsx("button", { className: "btn ghost small", onClick: async () => { if (confirm('Remove this solved lock from this device?')) {
                            await m.client?.removeSolution(s.id);
                            m.refresh();
                        } }, children: "Remove" })) : null] }), show ? (_jsxs("dl", { className: "kv small", style: { marginTop: 12 }, children: [_jsx("dt", { children: "Counter" }), _jsx("dd", { children: s.counter }), _jsx("dt", { children: "Order n" }), _jsx("dd", { className: "mono break", children: s.n }), _jsx("dt", { children: "k" }), _jsx("dd", { className: "mono break", children: s.k }), _jsx("dt", { children: "Root" }), _jsx("dd", { className: "mono break", children: s.root }), _jsx("dt", { children: "Commit" }), _jsx("dd", { className: "mono break", children: s.commit }), _jsx("dt", { children: "Calldata" }), _jsx("dd", { className: "mono break", children: s.calldata })] })) : null] }));
}
