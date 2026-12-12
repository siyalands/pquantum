import { lazy, Suspense, type ReactNode } from 'react';
import { Web3 } from '../web3/Web3';
import { useDeployment } from '../state/deployment';
import { useProtocol } from '../state/protocol';
import { AddressLink } from '../components/ui';
import { formatBits, formatEth, formatInt, formatUtc } from '../lib/format';
import { createdBefore, epochSize, priceOf } from '../lib/math';

const SECTIONS: [string, string][] = [
  ['mining', 'How mining works'],
  ['difficulty', 'Difficulty'],
  ['epochs', 'Epochs, price, rent'],
  ['reveal', 'Seed and reveal'],
  ['burn', 'Burn'],
  ['token', 'Token and pool'],
  ['contracts', 'Contracts'],
  ['risks', 'Risks'],
  ['b-contracts', 'For builders: contracts'],
  ['b-mining', 'Mining from your own code'],
  ['b-reading', 'Reading state'],
  ['b-frontend', 'Your own frontend'],
  ['b-pool', 'Token and pool (integrators)'],
  ['b-status', 'Status'],
];

// The builder section is its own chunk, fetched after the rest of the page has rendered.
const Builders = lazy(() => import('./Builders'));

export function Docs() {
  return (
    <Web3>
      <DocsPage />
    </Web3>
  );
}

function DocsPage() {
  const d = useDeployment();
  const p = useProtocol();
  const c = d.manifest.constants;
  const go = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    (el as HTMLElement | null)?.focus({ preventScroll: true });
  };
  return (
    <div className="wrap">
      <div className="page-head">
        <span className="label">Docs</span>
        <h1 style={{ fontSize: 'var(--t-h2)', marginTop: 8 }}>The rules, in plain words</h1>
        <p>Summarised from the specification the contracts implement (SPEC v1.2). Where this page and the contracts differ, the contracts decide.</p>
      </div>
      <div className="docs">
        <nav className="toc" aria-label="On this page">
          <span className="label">On this page</span>
          <ol>
            {SECTIONS.map(([id, t]) => <li key={id}><a href={`#/docs`} onClick={go(id)}>{t}</a></li>)}
          </ol>
        </nav>
        <article className="prose">
          <H id="mining">How mining works</H>
          <p>
            A lock is a discrete-logarithm problem on an elliptic curve. Its inputs are the chain id, the collection address, your address, the level, a serial
            you choose and a counter. They are hashed into a curve y² = x³ − 3x + b over a prime field of exactly <em>level</em> bits, and into two points G and
            P on it. The counter is searched until the curve has a prime number of points.
          </p>
          <p>
            Breaking the lock means finding the number k with k·G = P. The miner in this page uses Pollard's rho with distinguished points: many random walks on
            the curve, run in WebAssembly workers on every CPU thread, or on the GPU through WebGPU from 62 bits. The expected work is about 0.886 · 2^(b/2)
            curve operations for a b-bit lock, so +2 bits doubles the work. The time is random: a lock can take a fraction of the expected time or several
            times it.
          </p>
          <p>
            To mint, you send mint(level, serial, counter, n, k) with the exact mint price. The contract re-derives the curve, checks that n is its prime
            order and that k·G = P, and mints the NFT to the sender. The lock is bound to the sender's address: a solution is worthless to anyone else who sees
            it, and a relayer cannot mint for you. Each (address, serial) can be used once. A solved lock never expires. One mint per block.
          </p>

          <H id="difficulty">Difficulty</H>
          <p>
            The level is kept in units of 1/240 bit. Every mint raises it by 0.25 bit. While nobody mints it falls by 0.25 bit per minute, so it settles where
            mints arrive about once a minute. The lock you submit must have at least ceil(level) bits; a larger lock is accepted too.
          </p>
          <p>
            Each epoch has a floor of {c.startBits} + 2 × epoch bits. If nobody has minted for 60 minutes, the floor itself relaxes by 0.25 bit per minute, by at
            most 2 bits, never below {formatBits(c.startBits)}. The level started at {formatBits(c.launchBits)} at {formatUtc(c.mintStart)} on this deployment.
          </p>

          <H id="epochs">Epochs, price, rent</H>
          <p>
            NFTs are grouped in epochs of 8, 16, 32, 64… The price is flat inside an epoch: {formatEth(d.priceEpoch0)} in epoch 0, then 0.00002 ETH for every
            NFT minted in earlier epochs (burns do not lower it).
          </p>
          <table className="table" style={{ maxWidth: 560, margin: '8px 0 24px' }}>
            <thead><tr><th scope="col">Epoch</th><th scope="col">NFTs</th><th scope="col">Price</th><th scope="col">Floor</th></tr></thead>
            <tbody>
              {[0, 1, 2, 3, 4, 5, 6, 7].map((e) => (
                <tr key={e}>
                  <td>{e}</td>
                  <td>{formatInt(createdBefore(e) + 1n)}–{formatInt(createdBefore(e) + epochSize(e))}</td>
                  <td>{formatEth(priceOf(createdBefore(e) + 1n, d.priceEpoch0))}</td>
                  <td>{formatBits(c.startBits + 2 * e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            In epoch 0 the whole price goes to the hook. From epoch 1 on, 70 % of each price is rent for the NFTs of earlier epochs and 30 % goes to the hook.
            An epoch's NFTs start receiving rent with the first mint of the next epoch. Rent accrues per NFT, travels with it when it is transferred, and is
            paid to the owner by claim. While no NFT has been burned, every eligible NFT receives exactly 0.000014 ETH per later mint. A burned NFT's share is
            split: 30 % to the hook, 70 % to the NFTs still alive.
          </p>

          <H id="reveal">Seed and reveal</H>
          <p>
            Each NFT's seed comes from its commit (fixed by the lock and k) and the hash of the block after its mint block. The miner cannot know it at
            mint time; the builder of that next block can influence it (see Risks). Until it is fixed the NFT is sealed. Each mint reveals up to two older NFTs on its own; anyone can also call reveal from the
            second block after the mint. If nobody reveals within 8,191 blocks (about 27 hours), a fallback seed from the commit alone is used, and such an NFT shows the base value
            of every trait (no rare tier).
          </p>

          <H id="burn">Burn</H>
          <p>
            The owner can burn an NFT once a later NFT exists and 10 minutes have passed since its mint. The burn pays the NFT's unclaimed rent and the token
            contract mints PQ to the owner: 1,000 PQ during the NFT's own epoch, sliding linearly to 500 PQ over the next epoch, to 250 over the one after, and
            so on. Burning is irreversible. Burning before the pool opens is allowed.
          </p>

          <H id="token">Token and pool</H>
          <p>
            PQ ({c.tokenName}, 18 decimals) has no supply at deployment. It is minted by NFT burns and once by the hook at the pool opening. Anyone can burn
            their own PQ.
          </p>
          <p>
            The hook receives ETH from mints, trade fees and royalties. 25 % of every inflow is the project share; 75 % is the launch reserve before the
            opening and the buyback queue after it. Once {formatInt(c.tradingOpensAt)} NFTs exist, anyone can open the pool by calling openPool() on the hook: the whole reserve and reserve ÷ {formatEth(d.launchPrice)} newly minted PQ become one
            full-range position at {formatEth(d.launchPrice)} per PQ. That liquidity cannot be removed{__TESTNETS__ && d.manifest.testnetVariants ? ' on mainnet' : ''}. The trade fee is taken in ETH: 50 % at
            the opening, falling to 5 % within 60 seconds. The queue buys PQ inside later swaps and burns it, at most 1/125 of the pool's ETH per block and at
            most a 1 % price move per block. It is not guaranteed price support: a large queue can be captured by trading across many blocks.
          </p>

          <H id="contracts">Contracts</H>
          <p>
            {d.network.name} (chain id {d.chainId}){__TESTNETS__ && d.manifest.testnetVariants ? ', testnet variants' : ''}. Deployed at {formatUtc(d.manifest.deployTimestamp)}.
            {p.data ? <> {formatInt(p.data.totalMinted)} NFTs minted so far.</> : null}
          </p>
          <dl className="kv small" style={{ margin: '8px 0 24px' }}>
            <dt>Collection (NFT)</dt><dd><AddressLink address={d.collection.address} full /></dd>
            <dt>Token (PQ)</dt><dd><AddressLink address={d.token.address} full /></dd>
            <dt>Hook</dt><dd><AddressLink address={d.hook.address} full /></dd>
            <dt>Renderer</dt><dd><AddressLink address={d.manifest.addresses.renderer} full />{d.manifest.renderer?.placeholder ? ' (placeholder)' : ''}</dd>
            <dt>Primes</dt><dd><AddressLink address={d.manifest.addresses.primes} full /></dd>
            <dt>PoolManager</dt><dd><AddressLink address={d.manifest.addresses.poolManager} full /> (Uniswap v4)</dd>
            <dt>Project share to</dt><dd><AddressLink address={d.manifest.addresses.project} full /></dd>
            {__TESTNETS__ && d.manifest.addresses.sweeper && d.manifest.testnetVariants ? (<><dt>Sweeper</dt><dd><AddressLink address={d.manifest.addresses.sweeper} full /></dd></>) : null}
            <dt>Pool id</dt><dd className="mono break">{d.manifest.pool.poolId}</dd>
          </dl>
          <p>
            {__TESTNETS__ && d.manifest.testnetVariants
              ? 'The mainnet contracts have no owner, admin, pause, proxy or setter; every number is a constant or set once in the constructor. This deployment uses the testnet variants: they add sweep(), callable only by the sweeper address, which takes back the test ETH and removes the pool liquidity before a redeployment. After a sweep the deployment is retired.'
              : 'These contracts have no owner, admin, pause, proxy or setter; every number is a constant or set once in the constructor. Nobody, the project included, can withdraw the ETH they hold, remove the pool liquidity or change a rule.'}
          </p>

          <H id="risks">Risks</H>
          <ul>
            <li>The contracts have had two security reviews but no audit by an external firm. Bugs can lose funds.</li>
            {__TESTNETS__ && d.network.testnet ? <li>This is a testnet. Test ETH has no value, and the deployment can be swept and replaced at any time.</li> : null}
            <li>Nothing can be changed or paused after deployment, including mistakes.</li>
            <li>Mining time is random. Another miner can take the block you wanted; a failed mint costs gas, and your solution is kept for another try.</li>
            <li>The builder of the block after your mint block can choose your NFT's seed, and so its traits; a miner who is or pays a block builder can pick rare tiers. Ordinary miners cannot. Rarity is decoration only (accepted risk, SPEC 22.1).</li>
            <li>Rent depends on future mints, which may not happen. Burn rewards shrink as epochs pass.</li>
            <li>PQ has no promised value. Trading has fees and can lose money. This site does not give financial advice.</li>
            <li>This site is a static page that reads public RPC endpoints; check addresses on a block explorer before you sign.</li>
          </ul>

          <Suspense fallback={<p className="muted small" aria-busy="true">Loading the builder reference…</p>}>
            <Builders />
          </Suspense>
        </article>
      </div>
    </div>
  );
}

function H({ id, children }: { id: string; children: ReactNode }) {
  return <h2 id={id} tabIndex={-1} style={{ outline: 'none' }}>{children}</h2>;
}
