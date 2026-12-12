// Docs, "For builders": everything an integrator needs, self-contained (no repository link, by the owner's rule).
// Loaded as its own chunk after the rest of the Docs page. Function signatures and events are rendered from the ABIs
// bundled with this build, so they cannot drift from the contracts; prose was checked against docs/SPEC.md (v1.2),
// the ABIs and the lock test vectors on 2026-12-12.

import { useState, type ReactNode } from 'react';
import { useReadContract } from 'wagmi';
import type { Abi } from 'viem';
import { useDeployment } from '../state/deployment';
import { useProtocol } from '../state/protocol';
import { AddressLink } from '../components/ui';
import { formatInt } from '../lib/format';

// ------------------------------------------------------------------------------------------- small parts
function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn ghost small copy-btn"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
      aria-label={`${label}: ${text.length > 60 ? text.slice(0, 40) + '…' : text}`}
    >
      {done ? 'Copied' : label}
    </button>
  );
}

function Code({ children, title }: { children: string; title?: string }) {
  return (
    <figure className="codeblock">
      <figcaption>
        <span className="label">{title ?? 'code'}</span>
        <CopyButton text={children} />
      </figcaption>
      <pre tabIndex={0}><code>{children}</code></pre>
    </figure>
  );
}

function H({ id, children }: { id: string; children: ReactNode }) {
  return <h2 id={id} tabIndex={-1} style={{ outline: 'none' }}>{children}</h2>;
}

type AbiParam = { type: string; name?: string; indexed?: boolean; components?: AbiParam[] };
type AbiEntry = { type: string; name?: string; inputs?: AbiParam[]; outputs?: AbiParam[]; stateMutability?: string };
const pType = (p: AbiParam): string => (p.type.startsWith('tuple') ? `(${(p.components ?? []).map(pType).join(', ')})${p.type.slice(5)}` : p.type);
const param = (p: AbiParam) => `${pType(p)}${p.indexed ? ' indexed' : ''}${p.name ? ' ' + p.name : ''}`;

/** "name(type a, …) view returns (…)" from an ABI, or null if the ABI has no such function. */
function sig(abi: readonly unknown[], name: string): string | null {
  const f = (abi as AbiEntry[]).find((x) => x.type === 'function' && x.name === name);
  if (!f) return null;
  const mut = f.stateMutability && f.stateMutability !== 'nonpayable' ? ` ${f.stateMutability}` : '';
  const outs = f.outputs?.length ? ` returns (${f.outputs.map(param).join(', ')})` : '';
  return `${name}(${(f.inputs ?? []).map(param).join(', ')})${mut}${outs}`;
}
const events = (abi: readonly unknown[]) =>
  (abi as AbiEntry[]).filter((x) => x.type === 'event').map((e) => `${e.name}(${(e.inputs ?? []).map(param).join(', ')})`);

function Sigs({ abi, names }: { abi: readonly unknown[]; names: string[] }) {
  const lines = names.map((n) => sig(abi, n)).filter((x): x is string => !!x);
  return <Code title="from the ABI of this build">{lines.join('\n')}</Code>;
}

// ------------------------------------------------------------------------------------------- content
export default function Builders() {
  const d = useDeployment();
  const p = useProtocol();
  const m = d.manifest;
  const a = m.addresses;
  const c = m.constants;
  const base = typeof location !== 'undefined' ? location.origin + location.pathname.replace(/[^/]*$/, '') : 'https://pquantum.xyz/';
  const variants = __TESTNETS__ && m.testnetVariants;
  const cAbiFile = variants ? 'TestnetCollection.json' : 'Collection.json';
  const hAbiFile = variants ? 'TestnetHook.json' : 'Hook.json';
  const live = useReadContract({ address: d.hook.address, abi: d.hook.abi as Abi, functionName: 'poolKey', chainId: d.chainId, query: { staleTime: Infinity } });
  const key = live.data as readonly [string, string, number, number, string] | undefined;
  const cAbi = d.collection.abi as readonly unknown[];
  const hasOwed = !!sig(cAbi, 'owed');

  const rows: [string, string, string?][] = [
    ['Collection (ERC-721, mining, rent, burn)', d.collection.address, cAbiFile],
    ['Token PQ (ERC-20 + EIP-2612 permit)', d.token.address, 'Token.json'],
    ['Hook (Uniswap v4 hook, treasury, buyback)', d.hook.address, hAbiFile],
    ['Renderer (on-chain tokenURI)', a.renderer, 'Renderer.json'],
    ['Primes (the prime table as contract code)', a.primes],
    ['Uniswap v4 PoolManager', a.poolManager],
  ];

  return (
    <>
      <H id="b-contracts">For builders: contracts and ABIs</H>
      <p>
        Everything is permissionless: no API key, no allowlist, no account with this site. {variants
          ? 'The mainnet contracts have no owner, admin, pause, proxy or setter; this testnet deployment uses the testnet variants, which add one sweep function for a fixed address.'
          : 'The contracts have no owner, admin, pause, proxy or setter.'}{' '}
        Any frontend, bot or contract can call them directly.
      </p>
      <p>
        {d.network.name}, chain id {d.chainId}. Index events from block {formatInt(m.fromBlock)} (just before the deployment).
      </p>
      <div className="table-wrap">
        <table className="table stackable small">
          <thead><tr><th scope="col">Contract</th><th scope="col">Address</th><th scope="col">ABI</th></tr></thead>
          <tbody>
            {rows.map(([name, addr, abi]) => (
              <tr key={name}>
                <td data-label="Contract">{name}</td>
                <td data-label="Address"><span className="row nowrap-gap"><AddressLink address={addr} full /><CopyButton text={addr} /></span></td>
                <td data-label="ABI">{abi ? <a href={`abi/${abi}`} download>{abi}</a> : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Files served by this site, generated from the same build as the addresses above:
      </p>
      <Code title="urls">{[
        `${base}deployments/${d.chainId}.json   # addresses, constants, pool key, deployment block`,
        `${base}abi/Collection.json`,
        ...(variants ? [`${base}abi/TestnetCollection.json      # Collection + sweep (testnets)`] : []),
        `${base}abi/Hook.json`,
        ...(variants ? [`${base}abi/TestnetHook.json            # Hook + sweep (testnets)`] : []),
        `${base}abi/Token.json`,
        `${base}abi/Renderer.json`,
        `${base}llms.txt                       # short guide for AI agents (llms.txt convention)`,
        `${base}llms-full.txt                  # complete guide for AI agents, plain text`,
      ].join('\n')}</Code>
      <p className="small muted">Take addresses from this page, the manifest file or a block explorer you trust, and check the chain id. Never from a link someone sent you.</p>
      <p className="small muted">
        AI agents: llms.txt and llms-full.txt above describe the same contracts in plain text. They are generated by the build from the manifests and
        ABIs, like this page.
      </p>

      <H id="b-mining">Mining from your own code</H>
      <p>
        Notation: H(w₁, …, wₘ) = keccak256(abi.encode(w₁, …, wₘ)) with every word 32 bytes (no packed encoding); U(x) reads 32 bytes as a big-endian
        integer. Tags are keccak256 of ASCII strings. p = the prime for the level: exactly <em>level</em> bits, p ≡ 3 (mod 4), readable with
        primeOf(level).
      </p>
      <Code title="lock derivation (SPEC 5)">{`TAG_ROOT = keccak256("lock.v1.root")   TAG_B = keccak256("lock.v1.b")
TAG_G    = keccak256("lock.v1.g")      TAG_P = keccak256("lock.v1.p")

root = H(TAG_ROOT, chainId, collection, miner, level, serial, counter)
       // chainId = block.chainid, collection = the Collection address,
       // miner = the address that will send mint (msg.sender)
b    = U(H(TAG_B, root)) mod p         // invalid (BadCurve) if b == 0, 2 or p - 2
a    = p - 3                           // curve E: y^2 = x^3 + a*x + b over F_p

hashToCurve(tag):
    x = U(H(tag, root)) mod p
    loop:
        rhs = (x^3 + a*x + b) mod p
        y   = rhs^((p + 1) / 4) mod p  // no sign normalisation
        if y^2 mod p == rhs: return (x, y)
        x = (x + 1) mod p

G = hashToCurve(TAG_G)
P = hashToCurve(TAG_P)`}</Code>
      <p>
        Only some counters give a usable curve. Try counter = 0, 1, 2, … and keep the first whose group order n passes the contract's checks. The
        contract does not count points; you submit n and it verifies, in this order:
      </p>
      <Code title="what mint checks (SPEC 6, 7)">{`1. n is odd and n != p
2. Hasse: t = |n - (p + 1)|, u = t >> 1, r = t & 1;  u < 2^128 and u*(u + r) < p
3. embedding degree: p^i mod n != 1 for i = 1..32
4. n is prime: Miller-Rabin, 16 rounds, bases a_i = 2 + (U(H(TAG_MR, n, i)) mod (n - 3)),
   TAG_MR = keccak256("lock.v1.mr")        (isPrime(n) is a public view of exactly this)
5. n*G = O
6. 0 < k < n and k*G == P                  (else BadSolution)
   commit = H(keccak256("lock.v1.commit"), root, k)`}</Code>
      <p>
        So k is the discrete logarithm of P to the base G, the unique k in [1, n − 1] with k·G = P. Practical recipe: skip curves with a 2-torsion
        point (x³ − 3x + b has a root mod p, about 2/3 of them), count the rest by baby-step giant-step over the Hasse interval, keep the first prime order
        that passes the checks above, and also run your own strong primality test on n. Expect roughly 1.6 × level counters per lock; the search is a
        small fraction of the solve from 54 bits up.
      </p>
      <p>
        Solve with Pollard's rho with distinguished points (many parallel walks; this site's miner uses an additive walk with 2048 precomputed jump points,
        the negation map and fruitless-cycle escapes). The expected work is about √(π·n/4) group operations, so +2 bits doubles it. The time is random with a long tail: plan for 1.7 × the mean
        at the 90th percentile.
      </p>
      <div className="table-wrap">
        <table className="table small" style={{ maxWidth: 640 }}>
          <thead><tr><th scope="col">Level</th><th scope="col">Expected ops</th><th scope="col">1 thread</th><th scope="col">12 threads</th></tr></thead>
          <tbody>
            {([[54, '1.2e8', '7 s', '0.9 s'], [56, '2.4e8', '15 s', '1.9 s'], [58, '4.8e8', '29 s', '3.8 s'], [60, '9.5e8', '58 s', '7.5 s'], [64, '3.8e9', '3.9 min', '30 s'], [72, '6.1e10', '1.4 h', '12 min'], [80, '9.7e11', '23 h', '3.2 h']] as const).map((r) => (
              <tr key={r[0]}><td>{r[0]} bits</td><td>{r[1]}</td><td>{r[2]}</td><td>{r[3]}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        Means from measured WebAssembly rates on an Apple M6 laptop (16.4 M ops/s on one thread and 126.5 M on 12 up to 64 bits; 11.9 M and 84.9 M from 65
        to 96 bits). WebGPU together with WebAssembly workers reached about 860 M ops/s at 62 bits on the same machine. Your hardware will differ.
      </p>

      <h3>Submitting</h3>
      <Sigs abi={cAbi} names={['mint']} />
      <ul>
        <li>Selector 0x20895295. Send value = mintPrice() exactly (WrongPayment otherwise).</li>
        <li>
          The lock is bound to msg.sender. The NFT goes to the sender; a relayer or batching contract cannot mint for someone else (the lock would be a
          different curve, BadOrder). A smart-contract wallet can mint for itself if the lock is derived for the wallet's address, the call comes from the
          wallet, and it can hold ERC-721 tokens (no receiver callback is made).
        </li>
        <li>
          Accepted when 240 × level ≥ currentLevel() at the time of the mint, i.e. level ≥ requiredBits(). A larger lock is accepted too. Solutions never
          expire: a lock that is too small now becomes valid as the level decays.
        </li>
        <li>Each (miner, serial) can be minted once (serialUsed). Serials are free-form; 0, 1, 2, … is cheapest.</li>
        <li>One mint per block (OneMintPerBlock). If another mint takes the block, keep the solution and send again.</li>
        <li>Read first: requiredBits(), currentLevel(), mintPrice(), serialUsed(miner, serial); cross-check your derivation with lockRoot(…) and lockOf(…), which return the root and (p, b, Gx, Gy, Px, Py) for any inputs.</li>
      </ul>
      <Sigs abi={cAbi} names={['requiredBits', 'currentLevel', 'levelAt', 'floorBits', 'levelState', 'mintPrice', 'priceOf', 'serialUsed', 'primeOf', 'lockRoot', 'lockOf', 'isPrime']} />
      <Code title="pseudocode">{`level  = requiredBits()                     // or larger
serial = lowest s with serialUsed(me, s) == false
for counter in 0, 1, 2, ...:
    (b, G, P) = derive(chainId, collection, me, level, serial, counter)
    if b is degenerate or the curve has 2-torsion: continue
    n = pointCount(curve)                    // BSGS over the Hasse interval
    if passesChecks1to5(n, G): break
k = pollardRho(G, P, n)                      // k*G == P, 0 < k < n
check: lockOf(me, level, serial, counter) == (p, b, Gx, Gy, Px, Py)
wait until 240*level >= currentLevel()
simulate (eth_call), then send from "me":
    mint(level, serial, counter, n, k) with value = mintPrice(),
    gas = the node's estimate + headroom`}</Code>
      <h3>Worked example (test vector)</h3>
      <p>
        From the project's lock test vectors (level 54, chain id 1, collection 0x00000000000000000000000000000000000c0117, which is a test value, not a
        deployment). Recomputed for this page with viem; your implementation should reproduce every line.
      </p>
      <Code title="lock vector, level 54">{`chainId    1
collection 0x00000000000000000000000000000000000c0117
miner      0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
level 54   serial 0   counter 0
p          0x2957b14c85a63f
root       0xcf3b460d1f597b15744f17c36ffd24513e936c62e5019d3cda8acbff610512ab
b          0x68c5ecad2466c
G          (0x2134352e8486d3, 0xd728d97e8ea1e)     0 increments
P          (0x4e662a99dd107, 0x1d6353c8664d31)     1 increment
n          0x2957b14e4e2d0f
k          0xaa0812e65dc0
commit     0xa704d72ebcf7d9c1951e726ca3ef0063721439ff3743c5d87aeb7e4d2818a3ad`}</Code>

      <H id="b-reading">Reading state</H>
      <p>All of these are views; batch them with Multicall3 (0xcA11bde05977b3631167028862bE2a173976CA11) to save round trips.</p>
      <h3>Epochs, price, level</h3>
      <Sigs abi={cAbi} names={['totalMinted', 'totalBurned', 'totalSupply', 'currentEpoch', 'epochOf', 'epochSize', 'createdBefore', 'mintPrice', 'requiredBits']} />
      <h3>Rent</h3>
      <Sigs abi={cAbi} names={['claimable', 'claim', 'claimMany', 'owed', 'totalOwed', 'withdrawOwed', 'withdrawOwedTo']} />
      {hasOwed ? (
        <p className="small">Rent that cannot be delivered to an owner (a contract that refuses ETH) is credited to owed(account) instead of reverting; the account withdraws it with withdrawOwed().</p>
      ) : null}
      <h3>Burn</h3>
      <Sigs abi={cAbi} names={['canBurn', 'burnReward', 'burnRewardAt', 'burn']} />
      <p className="small">A burn needs a later NFT to exist and 10 minutes since the mint (canBurn returns readyAt). It pays the unclaimed rent and mints burnReward PQ.</p>
      <h3>Seed, reveal, metadata</h3>
      <Sigs abi={cAbi} names={['revealStatus', 'reveal', 'revealMany', 'seedOf', 'commitOf', 'mintedAt', 'mintBlock', 'levelOf', 'tokenURI', 'contractURI']} />
      <p className="small">
        revealStatus: 0 = not revealable yet, 1 = reveal() works now, 2 = revealed. tokenURI is fully on-chain: a data:application/json;base64 URI whose
        image is a data:image/svg+xml;base64 SVG, 7 to 16 KB, nothing hosted anywhere. As an eth_call it costs about 0.5 to 1.7 million gas
        (SPEC), so use a node whose eth_call gas cap allows that.
      </p>
      <h3>Events worth indexing</h3>
      <Code title={`Collection (${cAbiFile})`}>{events(cAbi).join('\n')}</Code>
      <Code title={`Hook (${hAbiFile})`}>{events(d.hook.abi as readonly unknown[]).join('\n')}</Code>
      <Code title="Token (Token.json)">{events(d.token.abi as readonly unknown[]).join('\n')}</Code>
      <p className="small muted">Mined is emitted after the payment to the hook, so other events of the same transaction can precede it in the log.</p>

      <H id="b-frontend">Running your own frontend</H>
      <p>
        This site is a static app with no backend. Another frontend needs only an Ethereum RPC endpoint (any provider; the call types used are eth_call,
        eth_getLogs, eth_estimateGas, eth_blockNumber, eth_getTransactionReceipt), the manifest and the ABIs above. Transactions go straight from the
        user's wallet to the contracts; no server of this project is involved.
      </p>
      <ul>
        <li>
          Gas: always use the node's estimate plus headroom (this site adds 50 % for mints and 25 % for everything else). Do not hard-code gas: storage
          creation is priced differently between networks and can be repriced by a network upgrade{__TESTNETS__ ? ' (Sepolia already runs the Glamsterdam repricing, where the same calls cost several times more)' : ''}.
        </li>
        <li>Take contract addresses only from a source you trust (the manifest of a build you verified), and check the chain id before every transaction.</li>
        <li>Show the user the target, value and calldata before asking for a signature, and simulate with eth_call first.</li>
        <li>Nothing here needs a signature over a message or a token approval. Never attach ETH to approve or transfer calls (since v1.2 they revert with WrongPayment if you do).</li>
      </ul>

      <H id="b-pool">Token and pool</H>
      <p>
        PQ: <span className="mono break">{d.token.address}</span> <CopyButton text={d.token.address} />, 18 decimals, EIP-2612 permit. The market is
        one Uniswap v4 pool with the hook. ETH is currency0 (the zero address); PoolKey, read live from the hook's poolKey() and from the manifest:
      </p>
      <Code title="PoolKey">{[
        `currency0   ${key?.[0] ?? m.pool.currency0}`,
        `currency1   ${key?.[1] ?? m.pool.currency1}`,
        `fee         ${key?.[2] ?? m.pool.fee}            // LP fee 0; the hook takes its fee in ETH`,
        `tickSpacing ${key?.[3] ?? m.pool.tickSpacing}`,
        `hooks       ${key?.[4] ?? m.pool.hooks}`,
        `poolId      ${m.pool.poolId}`,
        key ? '// read from hook.poolKey() just now' : '// from the manifest (live read pending)',
      ].join('\n')}</Code>
      <ul>
        <li>
          Fee: {c.feeBps / 100} % of the ETH side of every swap, taken by the hook. At the opening it starts at {c.decayStartBps / 100} % and falls
          linearly to {c.feeBps / 100} % within {c.decayWindowSeconds} seconds.
        </li>
        <li>
          Opening: anyone calls openPool() on the hook once {formatInt(c.tradingOpensAt)} NFTs exist
          {p.data ? <> ({formatInt(p.data.totalMinted)} now{p.data.launched ? ', the pool is open' : ''})</> : null}. It seeds one full-range position at{' '}
          {Number(c.launchPriceWei) / 1e18} ETH per PQ{variants ? ' (permanent on mainnet; the testnet sweep can remove it)' : ', which cannot be removed'}.
        </li>
        <li>
          Routers: bound trades by amounts, not by a price limit (sqrtPriceLimitX96). A swap with exact ETH specified pays the fee on the specified amount
          even if a price limit stops it early.
        </li>
      </ul>
      <ul>
        <li>
          Royalties (ERC-2981) are paid to the hook. Send them with a plain call that forwards gas, or as WETH; a payer that uses Solidity transfer or
          send (2,300 gas) cannot pay the hook, and depending on the payer the sale fails or the royalty is skipped.
        </li>
        <li>
          The buyback queue is not guaranteed price support: inside one block its limits hold, but a large queue can be captured by trading across many
          blocks (the gain comes out of the queue, never out of a user's balance).
        </li>
      </ul>
      <Sigs abi={d.hook.abi as readonly unknown[]} names={['openPool', 'launched', 'tradingOpen', 'tradingSince', 'currentFee', 'feeAt', 'poolKey', 'launchReserve', 'queue', 'capNow', 'buyback']} />

      <H id="b-status">Risks and status</H>
      <ul>
        <li>The contracts have had two security reviews during development (SPEC v1.2 implements their fixes) but no audit by an external firm. Use them at your own risk.</li>
        <li>Accepted risk: whoever builds the block after a mint can choose that token's seed, and so its traits (art and rarity only; no ETH at risk).</li>
        <li>{__TESTNETS__ && d.network.testnet ? 'These are testnet addresses. Mainnet addresses will be published on this page when the contracts are deployed there.' : 'These are the Ethereum mainnet addresses (chain id 1). The contracts are deployed and cannot be replaced or upgraded.'}</li>
        <li>Nothing can be changed after deployment, including mistakes.</li>
      </ul>
    </>
  );
}
