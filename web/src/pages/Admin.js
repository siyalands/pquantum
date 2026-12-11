import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// Owner view: pool status, "Open pool", project figures. Reached only through AdminGate (deployer wallet).
// Presentation only: openPool() is permissionless on-chain and this code ships in the public bundle. No privileged
// action (such as the testnet sweep) is offered here. Every figure is a real view function of the bundled ABIs.
import { useReadContracts } from 'wagmi';
import { useDeployment } from '../state/deployment';
import { useTx } from '../state/tx';
import { Notice, Stat, TxStatus, AddressLink } from '../components/ui';
import { formatEth, formatInt, formatPQ, formatUtc } from '../lib/format';
import { launchTokens } from '../lib/math';
import { explainError } from '../lib/errors';
export default function Admin() {
    const d = useDeployment();
    const h = { address: d.hook.address, abi: d.hook.abi, chainId: d.chainId };
    const r = useReadContracts({
        contracts: [
            { address: d.collection.address, abi: d.collection.abi, chainId: d.chainId, functionName: 'totalMinted' },
            { ...h, functionName: 'TRADING_OPENS_AT' },
            { ...h, functionName: 'launched' },
            { ...h, functionName: 'tradingSince' },
            { ...h, functionName: 'launchReserve' },
            { ...h, functionName: 'LAUNCH_PRICE' },
            { ...h, functionName: 'launchLiquidity' },
            { ...h, functionName: 'launchEthUsed' },
            { ...h, functionName: 'projectDue' },
            { ...h, functionName: 'queue' },
            { ...h, functionName: 'totals' },
        ],
        query: { refetchInterval: 15_000 },
    });
    const tx = useTx();
    const v = (i) => (r.data?.[i]?.status === 'success' ? r.data[i].result : undefined);
    const minted = v(0);
    const gate = v(1);
    const launched = v(2);
    const since = v(3);
    const reserve = v(4);
    const price = v(5);
    const liq = v(6);
    const ethUsed = v(7);
    const projectDue = v(8);
    const queue = v(9);
    const totals = v(10);
    const loading = r.isLoading;
    const canOpen = minted !== undefined && gate !== undefined && launched === false && minted >= gate;
    return (_jsxs("div", { className: "wrap", children: [_jsxs("div", { className: "page-head", children: [_jsx("span", { className: "label", children: "Admin" }), _jsx("h1", { style: { fontSize: 'var(--t-h2)', marginTop: 8 }, children: "Pool and project" }), _jsx("p", { className: "small muted", children: "Shown because the connected wallet is the deployer of this deployment. This hides nothing: openPool() can be called by anyone, and everything below is public chain data." })] }), r.error && !r.data ? _jsx(Notice, { kind: "error", title: "Cannot read the hook.", children: explainError(r.error) }) : null, _jsxs("section", { className: "section", "aria-labelledby": "pool-h", children: [_jsx("div", { className: "section-head", children: _jsx("h2", { id: "pool-h", children: "Pool" }) }), _jsxs("div", { className: "stats", children: [_jsx(Stat, { label: "NFTs minted / gate", loading: loading, value: minted !== undefined && gate !== undefined ? `${formatInt(minted)} / ${formatInt(gate)}` : '' }), _jsx(Stat, { label: "Pool", loading: loading, value: launched === undefined ? '' : launched ? 'Open' : 'Not open', sub: launched && since ? `since ${formatUtc(since)}` : undefined }), _jsx(Stat, { label: "Launch reserve", loading: loading, value: reserve !== undefined ? formatEth(reserve) : '', sub: launched ? `ETH used at the opening: ${ethUsed !== undefined ? formatEth(ethUsed) : '…'}` : undefined }), _jsx(Stat, { label: launched ? 'Liquidity (hook position)' : 'Projected launch position', loading: loading, value: launched ? (liq !== undefined ? formatInt(liq) : '') : reserve !== undefined && price ? `${formatEth(reserve)} + ${formatPQ(launchTokens(reserve, price), 2)}` : '', sub: !launched && price ? `at ${formatEth(price)} per PQ, full range` : undefined })] }), _jsxs("div", { className: "panel", style: { marginTop: 16 }, children: [_jsxs("div", { className: "row", children: [_jsx("button", { className: "btn", disabled: !canOpen || tx.busy, onClick: () => tx.run({ chainId: d.chainId, address: d.hook.address, abi: d.hook.abi, functionName: 'openPool' }), children: tx.busy ? (tx.state.phase === 'wallet' ? 'Confirm in wallet…' : 'Opening…') : 'Open pool' }), _jsx("span", { className: "small muted", children: launched ? 'The pool is open.' : canOpen ? 'Gas: the node’s estimate + 25 % (about 1.45 M on Sepolia).' : gate !== undefined && minted !== undefined ? `Possible once ${formatInt(gate)} NFTs exist (${formatInt(gate - minted)} to go).` : '' })] }), _jsx(TxStatus, { state: tx.state, success: "The pool is open." })] })] }), _jsxs("section", { className: "section", "aria-labelledby": "proj-h", children: [_jsx("div", { className: "section-head", children: _jsx("h2", { id: "proj-h", children: "Project and buyback" }) }), _jsxs("div", { className: "stats", children: [_jsx(Stat, { label: "Project share due", loading: loading, value: projectDue !== undefined ? formatEth(projectDue) : '', sub: "withdrawProject() pays it to the project address" }), _jsx(Stat, { label: "Project share paid", loading: loading, value: totals ? formatEth(totals[4]) : '' }), _jsx(Stat, { label: "Buyback queue", loading: loading, value: queue !== undefined ? formatEth(queue) : '', sub: launched ? undefined : '0 until the opening' }), _jsx(Stat, { label: "Hook funded (total)", loading: loading, value: totals ? formatEth(totals[0]) : '', sub: totals ? `fees ${formatEth(totals[1])} · buyback ${formatEth(totals[2])} · PQ burned ${formatPQ(totals[3], 2)}` : undefined })] }), _jsxs("p", { className: "small muted", style: { marginTop: 12 }, children: ["Project address ", _jsx(AddressLink, { address: d.manifest.addresses.project, full: true }), ". Hook ", _jsx(AddressLink, { address: d.hook.address, full: true }), "."] })] })] }));
}
