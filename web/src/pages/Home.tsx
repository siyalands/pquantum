import DecryptedText from '../components/reactbits/DecryptedText';
import { Link } from '../router';
import { Cells, MarkField, Stat } from '../components/ui';
import { useLive } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { formatBits, formatClock, formatEth, formatInt, formatUtc, unitsAsBits } from '../lib/format';

export function Home() {
  const { data, live, isLoading } = useLive();
  const d = useDeployment();
  const loading = isLoading || !data || !live;

  return (
    <>
      <section className="hero">
        <div className="wrap">
          <div>
            <p className="label enter">Proof of work on Ethereum{d.network.testnet ? ` · ${d.network.name} testnet` : ''}</p>
            <h1 style={{ marginTop: 16 }}>
              <DecryptedText text="Break a lock. Mint the proof." animateOn="view" sequential revealDirection="start" speed={28} characters="0123456789abcdef" />
            </h1>
            <p className="lead enter-2">
              Every lock is a small elliptic-curve problem derived from your own address: find the number k with k·G = P. Your browser solves it, the
              contract checks it, and the answer mints an NFT. The level, in bits, is the size of the lock the network requires right now.
            </p>
            <div className="row enter-3">
              <Link to="/mine" className="btn plain">Start mining</Link>
              <Link to="/docs" className="btn ghost plain">How it works</Link>
            </div>
          </div>
          <MarkField className="hero-field" />
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="section-head">
            <h2>Live from {d.network.name}</h2>
            <span className="status-line">
              {data?.blockNumber != null ? <>block <b>{formatInt(data.blockNumber)}</b></> : 'reading…'}
            </span>
          </div>
          <div className="stats">
            <Stat label="Level" accent loading={loading} value={live ? formatBits(live.required) : ''} sub={live ? <>controller at {unitsAsBits(live.units)} bits{Number.isFinite(live.nextDropIn) ? <>, −1 bit in {formatClock(live.nextDropIn)}</> : <>, on the floor</>}</> : null} />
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
              {!live.started ? <p className="small muted" style={{ marginTop: 12 }}>Minting opens at {formatUtc(data.mintStart)}.</p> : null}
            </div>
          ) : null}
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>Four steps</h2>
          <ol className="grid grid-4" style={{ listStyle: 'none', padding: 0, marginTop: 24 }}>
            {[
              ['01', 'Derive', 'Your address, a serial and the level give a fresh curve y² = x³ − 3x + b and two points G and P. Nobody else has this lock.'],
              ['02', 'Break', 'Your browser searches for k with k·G = P, on every CPU core (WebAssembly) or the GPU (WebGPU). Each +2 bits doubles the work.'],
              ['03', 'Mint', 'Send k with the mint price. The contract re-derives the lock, checks the answer and mints the NFT to the address the lock belongs to.'],
              ['04', 'Hold or burn', 'Later mints pay rent to earlier NFTs. Burning an NFT pays its rent and mints PQ. At 1,016 NFTs a Uniswap v4 pool opens.'],
            ].map(([n, t, s]) => (
              <li key={n} className="panel">
                <span className="label">{n}</span>
                <h3 style={{ marginTop: 8 }}>{t}</h3>
                <p className="small muted" style={{ marginTop: 8 }}>{s}</p>
              </li>
            ))}
          </ol>
          <p className="small muted" style={{ marginTop: 24 }}>
            No owner and no admin keys in the mainnet contracts; every rule is fixed at deployment.{' '}
            {d.network.testnet ? 'This testnet deployment uses the testnet variants, which add a sweep for the deployer. ' : ''}
            <Link to="/docs">Read the rules and the risks</Link>.
          </p>
        </div>
      </section>
    </>
  );
}
