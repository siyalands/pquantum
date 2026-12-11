// Owner view: pool status, "Open pool", project figures. Reached only through AdminGate (deployer wallet).
// Presentation only: openPool() is permissionless on-chain and this code ships in the public bundle. No privileged
// action (such as the testnet sweep) is offered here. Every figure is a real view function of the bundled ABIs.

import { useReadContracts } from 'wagmi';
import type { Abi } from 'viem';
import { useDeployment } from '../state/deployment';
import { useTx } from '../state/tx';
import { Notice, Stat, TxStatus, AddressLink } from '../components/ui';
import { formatEth, formatInt, formatPQ, formatUtc } from '../lib/format';
import { launchTokens } from '../lib/math';
import { explainError } from '../lib/errors';

export default function Admin() {
  const d = useDeployment();
  const h = { address: d.hook.address, abi: d.hook.abi as Abi, chainId: d.chainId } as const;
  const r = useReadContracts({
    contracts: [
      { address: d.collection.address, abi: d.collection.abi as Abi, chainId: d.chainId, functionName: 'totalMinted' },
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
  const v = (i: number) => (r.data?.[i]?.status === 'success' ? r.data[i].result : undefined);
  const minted = v(0) as bigint | undefined;
  const gate = v(1) as bigint | undefined;
  const launched = v(2) as boolean | undefined;
  const since = v(3) as bigint | undefined;
  const reserve = v(4) as bigint | undefined;
  const price = v(5) as bigint | undefined;
  const liq = v(6) as bigint | undefined;
  const ethUsed = v(7) as bigint | undefined;
  const projectDue = v(8) as bigint | undefined;
  const queue = v(9) as bigint | undefined;
  const totals = v(10) as readonly [bigint, bigint, bigint, bigint, bigint] | undefined;
  const loading = r.isLoading;
  const canOpen = minted !== undefined && gate !== undefined && launched === false && minted >= gate;

  return (
    <div className="wrap">
      <div className="page-head">
        <span className="label">Admin</span>
        <h1 style={{ fontSize: 'var(--t-h2)', marginTop: 8 }}>Pool and project</h1>
        <p className="small muted">
          Shown because the connected wallet is the deployer of this deployment. This hides nothing: openPool() can be called by anyone, and everything
          below is public chain data.
        </p>
      </div>
      {r.error && !r.data ? <Notice kind="error" title="Cannot read the hook.">{explainError(r.error)}</Notice> : null}
      <section className="section" aria-labelledby="pool-h">
        <div className="section-head"><h2 id="pool-h">Pool</h2></div>
        <div className="stats">
          <Stat label="NFTs minted / gate" loading={loading} value={minted !== undefined && gate !== undefined ? `${formatInt(minted)} / ${formatInt(gate)}` : ''} />
          <Stat label="Pool" loading={loading} value={launched === undefined ? '' : launched ? 'Open' : 'Not open'} sub={launched && since ? `since ${formatUtc(since)}` : undefined} />
          <Stat label="Launch reserve" loading={loading} value={reserve !== undefined ? formatEth(reserve) : ''} sub={launched ? `ETH used at the opening: ${ethUsed !== undefined ? formatEth(ethUsed) : '…'}` : undefined} />
          <Stat
            label={launched ? 'Liquidity (hook position)' : 'Projected launch position'}
            loading={loading}
            value={launched ? (liq !== undefined ? formatInt(liq) : '') : reserve !== undefined && price ? `${formatEth(reserve)} + ${formatPQ(launchTokens(reserve, price), 2)}` : ''}
            sub={!launched && price ? `at ${formatEth(price)} per PQ, full range` : undefined}
          />
        </div>
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="row">
            <button
              className="btn"
              disabled={!canOpen || tx.busy}
              onClick={() => tx.run({ chainId: d.chainId, address: d.hook.address, abi: d.hook.abi as Abi, functionName: 'openPool' })}
            >
              {tx.busy ? (tx.state.phase === 'wallet' ? 'Confirm in wallet…' : 'Opening…') : 'Open pool'}
            </button>
            <span className="small muted">
              {launched ? 'The pool is open.' : canOpen ? 'Gas: the node’s estimate + 25 % (about 1.45 M on Sepolia).' : gate !== undefined && minted !== undefined ? `Possible once ${formatInt(gate)} NFTs exist (${formatInt(gate - minted)} to go).` : ''}
            </span>
          </div>
          <TxStatus state={tx.state} success="The pool is open." />
        </div>
      </section>
      <section className="section" aria-labelledby="proj-h">
        <div className="section-head"><h2 id="proj-h">Project and buyback</h2></div>
        <div className="stats">
          <Stat label="Project share due" loading={loading} value={projectDue !== undefined ? formatEth(projectDue) : ''} sub="withdrawProject() pays it to the project address" />
          <Stat label="Project share paid" loading={loading} value={totals ? formatEth(totals[4]) : ''} />
          <Stat label="Buyback queue" loading={loading} value={queue !== undefined ? formatEth(queue) : ''} sub={launched ? undefined : '0 until the opening'} />
          <Stat label="Hook funded (total)" loading={loading} value={totals ? formatEth(totals[0]) : ''} sub={totals ? `fees ${formatEth(totals[1])} · buyback ${formatEth(totals[2])} · PQ burned ${formatPQ(totals[3], 2)}` : undefined} />
        </div>
        <p className="small muted" style={{ marginTop: 12 }}>
          Project address <AddressLink address={d.manifest.addresses.project} full />. Hook <AddressLink address={d.hook.address} full />.
        </p>
      </section>
    </div>
  );
}
