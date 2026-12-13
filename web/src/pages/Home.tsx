import { lazy, Suspense } from 'react';
import DecryptedText from '../components/reactbits/DecryptedText';
import { Link } from '../router';
import { MarkField, Stat } from '../components/ui';
import { useSite } from '../state/site';
import { marketLink, X_URL } from '../config/market';

// The live numbers need the chain code; the rest of the page paints without it. The skeleton has the final layout.
const HomeLive = lazy(() => import('./HomeLive'));

export function LiveSkeleton({ name }: { name: string }) {
  return (
    <>
      <div className="section-head">
        <h2>Live from {name}</h2>
        <span className="status-line">reading…</span>
      </div>
      <div className="stats">
        {['Level', 'Mint price', 'NFTs minted', 'Pool'].map((l) => <Stat key={l} label={l} loading value="" sub=" " />)}
      </div>
      <div className="panel flat live-epoch-placeholder" style={{ marginTop: 16 }} aria-hidden="true" />
    </>
  );
}

export function Home() {
  const d = useSite();
  const market = marketLink(d.chainId);

  return (
    <>
      <section className="hero">
        <div className="wrap">
          <div>
            <p className="label enter">Proof of work on Ethereum{__TESTNETS__ && d.network.testnet ? ` · ${d.network.name} testnet` : ''}</p>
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
            <p className="small enter-3" style={{ marginTop: 16 }}>
              {market ? <><a href={market.href} target="_blank" rel="noopener noreferrer">Collection on {market.name}</a><span className="muted" aria-hidden="true"> · </span></> : null}
              <a href={X_URL} target="_blank" rel="noopener noreferrer">PQuantum on X</a>
            </p>
          </div>
          <MarkField className="hero-field" />
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <Suspense fallback={<LiveSkeleton name={d.network.name} />}>
            <HomeLive />
          </Suspense>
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
            {__TESTNETS__ && d.manifest.testnetVariants
              ? 'No owner and no admin keys in the mainnet contracts; every rule is fixed at deployment. This testnet deployment uses the testnet variants, which add a sweep for the deployer. '
              : 'The contracts have no owner and no admin keys; every rule was fixed at deployment and nothing can be changed, paused or withdrawn by the project. '}
            <Link to="/docs">Read the rules and the risks</Link>.
          </p>
        </div>
      </section>
    </>
  );
}
