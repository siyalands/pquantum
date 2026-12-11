import { useConnection, useReadContract } from 'wagmi';
import { useLive } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { useTx } from '../state/tx';
import { Cells, Notice, Stat, TxStatus, AddressLink } from '../components/ui';
import * as M from '../lib/math';
import { formatBps, formatClock, formatEth, formatEthShort, formatInt, formatPQ, formatUtc } from '../lib/format';
import { explainError } from '../lib/errors';

export function Token() {
  const d = useDeployment();
  const { data, live, error, refetch } = useLive();
  const { address } = useConnection();
  const bal = useReadContract({ address: d.token.address, abi: d.token.abi, functionName: 'balanceOf', args: address ? [address] : undefined, chainId: d.chainId, query: { enabled: !!address, refetchInterval: 12_000 } });
  const openTx = useTx();
  const loading = !data || !live;

  if (error && !data) return <div className="wrap section"><Notice kind="error" title="Cannot read the token and the hook." action={<button className="btn small" onClick={() => refetch()}>Retry</button>}>{explainError(error)}</Notice></div>;

  const projectedT = data ? M.launchTokens(data.launchReserve, d.launchPrice) : 0n;
  const minted = data?.totalMinted ?? 0n;
  const gate = d.tradingOpensAt;
  const depth = data && data.launched ? M.poolDepth(data.launchLiquidity, data.sqrtPriceX96) : null;
  const price = data && data.launched ? M.weiPerToken(data.sqrtPriceX96) : null;
  const inDecay = data && live && data.launched && live.t < data.tradingSince + d.manifest.constants.decayWindowSeconds;
  const capLive = data && data.launched ? M.capAt(data.launchLiquidity, data.sqrtPriceX96, BigInt(d.manifest.constants.capDivisor)) : 0n;

  return (
    <div className="wrap">
      <div className="page-head">
        <span className="label">Token</span>
        <h1 style={{ fontSize: 'var(--t-h2)', marginTop: 8 }}>PQ and the pool</h1>
        <p>
          PQ is an ERC-20 with no supply at deployment. It is minted in two ways only: when an NFT is burned, and once by the hook when the Uniswap v4 pool
          opens. The pool opens when NFT {formatInt(gate)} exists; its liquidity can never be removed{d.network.testnet ? ' (on mainnet; the testnet hook has a sweep)' : ''}.
        </p>
      </div>

      <div className="stats">
        <Stat label="PQ supply" loading={loading} value={data ? formatPQ(data.tokenSupply, 2, false) : ''} sub="PQ in existence" />
        <Stat label="Launch mint" loading={loading} value={data ? (data.launched ? formatPQ(data.launchSupply, 2, false) : 'not yet') : ''} sub="minted into the pool at the opening" />
        <Stat label="Your PQ" loading={!!address && bal.isLoading} value={address ? (bal.data !== undefined ? formatPQ(bal.data as bigint, 4, false) : '–') : '–'} sub={address ? 'in the connected wallet' : 'connect a wallet to see it'} />
        <Stat label="Pool" loading={loading} value={data ? (data.launched ? 'Open' : 'Closed') : ''} sub={data ? (data.launched ? `since ${formatUtc(data.tradingSince)}` : `${formatInt(minted)} of ${formatInt(gate)} NFTs`) : null} />
      </div>

      {data && live && !data.launched ? (
        <section className="section" aria-labelledby="gate-h">
          <div className="section-head"><h2 id="gate-h">Before the opening</h2></div>
          <div className="grid grid-2">
            <div className="panel">
              <span className="label">Progress to NFT {formatInt(gate)}</span>
              <p className="figure" style={{ margin: '12px 0' }}>{formatInt(minted)} <span className="muted" style={{ fontWeight: 400, fontSize: 'var(--t-h3)' }}>/ {formatInt(gate)}</span></p>
              <Cells total={64} done={Math.floor((Number(minted) / Number(gate)) * 64)} label={`${minted} of ${gate} NFTs minted`} />
              <p className="small muted" style={{ marginTop: 12 }}>
                The mint that creates NFT {formatInt(gate)} opens the pool in the same transaction if it is sent with enough gas (this site adds 600,000 to the
                estimate for it). Otherwise anyone can call openPool() afterwards.
              </p>
              {minted >= gate ? (
                <div className="stack" style={{ marginTop: 12 }}>
                  <button className="btn" disabled={!address || openTx.busy} onClick={() => openTx.run({ chainId: d.chainId, address: d.hook.address, abi: d.hook.abi, functionName: 'openPool' })}>Open the pool</button>
                  <TxStatus state={openTx.state} success="The pool is open." />
                </div>
              ) : null}
            </div>
            <div className="panel">
              <span className="label">Launch reserve</span>
              <dl className="kv" style={{ marginTop: 12 }}>
                <dt>Reserve now</dt><dd>{formatEth(data.launchReserve)}</dd>
                <dt>Project share</dt><dd>{formatEth(data.projectDue + data.totals.projectPaid)} <span className="muted">(25 % of every hook inflow)</span></dd>
                <dt>Launch price</dt><dd>{formatEth(d.launchPrice)} per PQ</dd>
                <dt>PQ for the pool</dt><dd>{formatPQ(projectedT, 2)} <span className="muted">if it opened now (reserve ÷ launch price)</span></dd>
              </dl>
              <p className="small muted" style={{ marginTop: 12 }}>
                75 % of the ETH the hook receives is the reserve. The hook receives the whole mint price in epoch 0 and 30 % of it from epoch 1 (more once NFTs are burned), plus royalties and anything sent to it. At the
                opening the whole reserve and the matching PQ become one permanent full-range position. Without burns the reserve at NFT {formatInt(gate)} is
                1.536606 ETH.
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {data && live && data.launched && depth && price !== null ? (
        <section className="section" aria-labelledby="pool-h">
          <div className="section-head"><h2 id="pool-h">Pool</h2><span className="small muted">ETH / PQ, Uniswap v4, hook <AddressLink address={d.hook.address} /></span></div>
          <div className="grid grid-2">
            <div className="panel">
              <dl className="kv">
                <dt>Pool price</dt><dd>{formatEthShort(price, 12)} per PQ</dd>
                <dt>ETH in the pool</dt><dd>{formatEthShort(depth.eth)} <span className="muted">(approximate)</span></dd>
                <dt>PQ in the pool</dt><dd>{formatPQ(depth.token, 2)} <span className="muted">(approximate)</span></dd>
                <dt>Trade fee</dt>
                <dd>{formatBps(live.fee)}{inDecay ? <> · launch decay ends in {formatClock(data.tradingSince + d.manifest.constants.decayWindowSeconds - live.t)}</> : null}</dd>
              </dl>
              <p className="small muted" style={{ marginTop: 12 }}>
                The fee is taken in ETH by the hook: {formatBps(d.manifest.constants.decayStartBps)} at the opening, falling linearly to {formatBps(d.manifest.constants.feeBps)} over {d.manifest.constants.decayWindowSeconds} s.
              </p>
            </div>
            <div className="panel">
              <dl className="kv">
                <dt>Buyback queue</dt><dd>{formatEth(data.queue)}</dd>
                <dt>Cap per block</dt><dd>{formatEthShort(data.capNow || capLive)} <span className="muted">(1/{d.manifest.constants.capDivisor} of the pool's ETH)</span></dd>
                <dt>Spent on buyback</dt><dd>{formatEthShort(data.totals.spentOnBuyback)}</dd>
                <dt>PQ bought and burned</dt><dd>{formatPQ(data.totals.tokenBurned, 2)}</dd>
                <dt>Fees taken</dt><dd>{formatEthShort(data.totals.fees)}</dd>
              </dl>
              <p className="small muted" style={{ marginTop: 12 }}>
                75 % of every inflow after the opening waits in the queue and is spent buying PQ, which is burned. Each block spends at most the cap and moves
                the price at most {formatBps(d.manifest.constants.priceLimitBps)} from the price at the start of the block. It runs inside other people's swaps
                or through buyback().
              </p>
            </div>
          </div>
        </section>
      ) : null}

      <section className="section" aria-labelledby="swap-h">
        <h2 id="swap-h">Swapping</h2>
        <div className="stack" style={{ marginTop: 16 }}>
          <p>
            This site has no swap form yet. {data && !data.launched ? 'Before the opening there is no pool, so nothing can be traded. ' : ''}
            Once the pool is open, it trades through any Uniswap v4 router as the pool with currency0 ETH, currency1 PQ, LP fee 0, tick spacing 60 and the hook
            address below. Set an amount limit, not a price limit: the hook charges its fee on the amount you specify, so a swap stopped early by a price limit
            still pays the full fee.
          </p>
          <dl className="kv small" style={{ marginTop: 24 }}>
            <dt>Pool id</dt><dd className="mono break">{d.manifest.pool.poolId}</dd>
            <dt>PQ token</dt><dd><AddressLink address={d.token.address} full /></dd>
            <dt>Hook</dt><dd><AddressLink address={d.hook.address} full /></dd>
            <dt>PoolManager</dt><dd><AddressLink address={d.manifest.addresses.poolManager} full /></dd>
            <dt>Universal Router</dt><dd><AddressLink address={d.network.uniswap.universalRouter} full /> <span className="muted">(Uniswap's, not tested with this hook)</span></dd>
          </dl>
        </div>
      </section>
    </div>
  );
}
