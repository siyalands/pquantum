// Owner view: pool status, "Open pool", project figures and the hook's three maintenance calls. Reached only through
// AdminGate (deployer wallet). Presentation only: openPool(), withdrawProject(), buyback() and unwrapRoyalties() are
// permissionless on-chain (anyone can call them from anywhere) and this code ships in the public bundle. No
// privileged action is offered here (the testnet variants' sweep is not, and the mainnet contracts have none).
// Every figure is a real view function of the bundled ABIs; the WETH balance is balanceOf(hook) on the manifest's WETH.
//
// What the three calls do (contracts/market/src/Hook.sol):
//   withdrawProject()  sends the whole projectDue() to the immutable PROJECT address, whoever calls it.
//                      Reverts NothingDue when it is 0, TransferFailed when PROJECT refuses ETH.
//   buyback()          reverts TradingClosed before openPool(). Afterwards it buys PQ with at most
//                      min(queue, cap of this block - already spent in this block) ETH and burns it; with nothing to
//                      do it succeeds without an effect. Every swap in the pool runs the same code by itself.
//   unwrapRoyalties()  unwraps the hook's whole WETH balance and accounts it like received ETH (project share +
//                      launch reserve or buyback queue). Reverts NothingDue when the balance is 0.

import { useReadContracts } from 'wagmi';
import { erc20Abi, type Abi } from 'viem';
import type { ReactNode } from 'react';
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
      { ...h, functionName: 'capNow' },
      { address: d.manifest.addresses.weth, abi: erc20Abi, chainId: d.chainId, functionName: 'balanceOf', args: [d.hook.address] },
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
  const capNow = v(11) as bigint | undefined;
  const wethBalance = v(12) as bigint | undefined;
  const loading = r.isLoading;
  const project = d.manifest.addresses.project;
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
              {launched ? 'The pool is open.' : canOpen ? `Gas: the node’s estimate + 25 %${__TESTNETS__ && d.network.testnet ? ' (about 1.45 M on Sepolia)' : ' (about 0.4 M when measured on a fork of mainnet; a network upgrade can change it)'}.` : gate !== undefined && minted !== undefined ? `Possible once ${formatInt(gate)} NFTs exist (${formatInt(gate - minted)} to go).` : ''}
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
          Project address <AddressLink address={project} full />. Hook <AddressLink address={d.hook.address} full />.
        </p>
      </section>
      <section className="section" aria-labelledby="maint-h">
        <div className="section-head"><h2 id="maint-h">Maintenance</h2></div>
        <p className="small muted">
          Three functions of the hook that anyone may call. None takes an argument or ETH, and none can send anything to the caller.
        </p>
        <Maintenance
          fn="withdrawProject"
          label="Withdraw project share"
          busyLabel="Withdrawing…"
          success="Project share sent to the project address."
          figure={<>Due now: <b data-testid="project-due">{projectDue !== undefined ? formatEth(projectDue) : '…'}</b></>}
          reason={projectDue === undefined ? 'Reading the hook…' : projectDue === 0n ? 'Nothing is due (the call would revert with NothingDue).' : null}
        >
          The ETH goes to the project address <AddressLink address={project} full />, not to the wallet that sends the transaction. If that address refuses ETH the call reverts and the amount stays due.
        </Maintenance>
        <Maintenance
          fn="buyback"
          label="Run buyback"
          busyLabel="Buying back…"
          success="Buyback transaction confirmed. The queue above shows what is left; a call in a block whose cap is already spent changes nothing."
          figure={<>Queue: <b data-testid="buyback-queue">{queue !== undefined ? formatEth(queue) : '…'}</b> · cap per block now: <b data-testid="buyback-cap">{capNow !== undefined ? formatEth(capNow) : '…'}</b></>}
          reason={launched === undefined || queue === undefined ? 'Reading the hook…' : !launched ? 'The pool is not open (the call would revert with TradingClosed).' : queue === 0n ? 'The queue is empty.' : null}
        >
          Swaps in the pool already trigger the buyback automatically; this button is only for quiet periods. One call spends at most the cap of its block (less if swaps of that block already used it) and never moves the price more than 1 % above the price at the start of the block; the PQ it buys is burned.
        </Maintenance>
        <Maintenance
          fn="unwrapRoyalties"
          label="Unwrap royalties"
          busyLabel="Unwrapping…"
          success="WETH unwrapped and accounted."
          figure={<>WETH held by the hook: <b data-testid="hook-weth">{wethBalance !== undefined ? formatEth(wethBalance).replace(/ETH$/, 'WETH') : '…'}</b></>}
          reason={wethBalance === undefined ? 'Reading the WETH balance…' : wethBalance === 0n ? 'The hook holds no WETH (the call would revert with NothingDue).' : null}
        >
          Royalties paid in WETH arrive at the hook as a token balance. This unwraps all of it and accounts it like ETH received: the project share becomes due and the rest joins the {launched ? 'buyback queue' : 'launch reserve'}.
        </Maintenance>
      </section>
    </div>
  );
}

/** One permissionless maintenance call of the hook: the live figure, the button, and why it is disabled. */
function Maintenance(p: { fn: 'withdrawProject' | 'buyback' | 'unwrapRoyalties'; label: string; busyLabel: string; success: string; figure: ReactNode; reason: string | null; children: ReactNode }) {
  const d = useDeployment();
  const tx = useTx();
  return (
    <div className="panel" style={{ marginTop: 16 }} data-testid={`maint-${p.fn}`}>
      <p style={{ margin: 0 }}>{p.figure}</p>
      <p className="small muted" style={{ marginTop: 6 }}>{p.children}</p>
      <div className="row" style={{ marginTop: 10 }}>
        <button
          className="btn plain"
          disabled={p.reason !== null || tx.busy}
          onClick={() => tx.run({ chainId: d.chainId, address: d.hook.address, abi: d.hook.abi as Abi, functionName: p.fn })}
        >
          {tx.busy ? (tx.state.phase === 'wallet' ? 'Confirm in wallet…' : p.busyLabel) : p.label}
        </button>
        <span className="small muted" data-testid={`maint-${p.fn}-note`}>{p.reason ?? `${p.fn}() on the hook · gas: the node’s estimate + 25 %.`}</span>
      </div>
      <TxStatus state={tx.state} success={p.success} />
    </div>
  );
}
