import { withWeb3 } from '../web3/Web3';
import { Cells, Stat } from '../components/ui';
import { useLive } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { formatBits, formatClock, formatEth, formatInt, formatUtc, unitsAsBits } from '../lib/format';
import { MintCountdown } from '../components/MintCountdown';

function HomeLive() {
  const { data, live, isLoading, stale, ageSeconds } = useLive();
  const d = useDeployment();
  const loading = isLoading || !data || !live;
  return (
    <>
          <div className="section-head">
            <h2>Live from {d.network.name}</h2>
            <span className="status-line">
              {data?.blockNumber != null ? <>block <b>{formatInt(data.blockNumber)}</b>{stale ? <> · updating (last read {ageSeconds}s ago)</> : null}</> : 'reading…'}
            </span>
          </div>
          <MintCountdown />
          <div className="stats"{...(live && !live.started ? { style: { marginTop: 16 } } : {})}>
            <Stat label="Level" accent loading={loading} value={live ? formatBits(live.required) : ''} sub={live ? !live.started ? <>the starting level; it falls after the opening</> : <>controller at {unitsAsBits(live.units)} bits{Number.isFinite(live.nextDropIn) ? <>, −1 bit in {formatClock(live.nextDropIn)}</> : <>, on the floor</>}</> : null} />
            <Stat label="Mint price" loading={loading} value={live ? formatEth(live.price) : ''} sub={live ? <>epoch {live.epoch.epoch}</> : null} />
            <Stat label="NFTs minted" loading={loading} value={data ? formatInt(data.totalMinted) : ''} sub={data ? <>{formatInt(data.totalBurned)} burned</> : null} />
            <Stat
              label="Pool"
              loading={loading}
              value={data ? (data.launched ? 'Open' : 'Closed') : ''}
              sub={data && live ? (data.launched ? <>since {formatUtc(data.tradingSince)}</> : <>opens at {formatInt(d.tradingOpensAt)} mints, {formatInt(live.gateLeft)} to go</>) : null}
            />
          </div>
          {live && data ? (
            <div className="panel flat" style={{ marginTop: 16 }}>
              <div className="panel-head">
                <span className="label">Epoch {live.epoch.epoch}: NFTs {formatInt(live.epoch.firstId)}–{formatInt(live.epoch.lastId)}</span>
                <span className="small muted">{formatInt(live.epoch.mintedInEpoch)} of {formatInt(live.epoch.size)} minted · floor {formatBits(live.floor)}</span>
              </div>
              <Cells total={Number(live.epoch.size)} done={Number(live.epoch.mintedInEpoch)} label={`Epoch ${live.epoch.epoch} progress`} />
              {!live.started ? <p className="small muted" style={{ marginTop: 12 }}>Minting opens at {formatUtc(data.mintStart)}.</p> : data.totalMinted === 0n ? <p className="small muted" style={{ marginTop: 12 }}>Minting is open. Nothing has been minted yet.</p> : null}
            </div>
          ) : (
            <div className="panel flat live-epoch-placeholder" style={{ marginTop: 16 }} aria-hidden="true" />
          )}
    </>
  );
}

export default withWeb3(HomeLive);
