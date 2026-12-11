import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// Docs, "For builders": everything an integrator needs, self-contained (no repository link, by the owner's rule).
// Loaded as its own chunk after the rest of the Docs page. Function signatures and events are rendered from the ABIs
// bundled with this build, so they cannot drift from the contracts; prose was checked against docs/SPEC.md (v1.2),
// the ABIs and the lock test vectors on 2026-12-12.
import { useState } from 'react';
import { useReadContract } from 'wagmi';
import { useDeployment } from '../state/deployment';
import { useProtocol } from '../state/protocol';
import { AddressLink } from '../components/ui';
import { formatInt } from '../lib/format';
export const BUILDER_SECTIONS = [
    ['b-contracts', 'Contracts and ABIs'],
    ['b-mining', 'Mining from your own code'],
    ['b-reading', 'Reading state'],
    ['b-frontend', 'Running your own frontend'],
    ['b-pool', 'Token and pool'],
    ['b-status', 'Risks and status'],
];
// ------------------------------------------------------------------------------------------- small parts
function CopyButton({ text, label = 'Copy' }) {
    const [done, setDone] = useState(false);
    return (_jsx("button", { type: "button", className: "btn ghost small copy-btn", onClick: () => {
            void navigator.clipboard?.writeText(text).then(() => {
                setDone(true);
                setTimeout(() => setDone(false), 1200);
            });
        }, "aria-label": `${label}: ${text.length > 60 ? text.slice(0, 40) + '…' : text}`, children: done ? 'Copied' : label }));
}
function Code({ children, title }) {
    return (_jsxs("figure", { className: "codeblock", children: [_jsxs("figcaption", { children: [_jsx("span", { className: "label", children: title ?? 'code' }), _jsx(CopyButton, { text: children })] }), _jsx("pre", { tabIndex: 0, children: _jsx("code", { children: children }) })] }));
}
function H({ id, children }) {
    return _jsx("h2", { id: id, tabIndex: -1, style: { outline: 'none' }, children: children });
}
const pType = (p) => (p.type.startsWith('tuple') ? `(${(p.components ?? []).map(pType).join(', ')})${p.type.slice(5)}` : p.type);
const param = (p) => `${pType(p)}${p.indexed ? ' indexed' : ''}${p.name ? ' ' + p.name : ''}`;
/** "name(type a, …) view returns (…)" from an ABI, or null if the ABI has no such function. */
function sig(abi, name) {
    const f = abi.find((x) => x.type === 'function' && x.name === name);
    if (!f)
        return null;
    const mut = f.stateMutability && f.stateMutability !== 'nonpayable' ? ` ${f.stateMutability}` : '';
    const outs = f.outputs?.length ? ` returns (${f.outputs.map(param).join(', ')})` : '';
    return `${name}(${(f.inputs ?? []).map(param).join(', ')})${mut}${outs}`;
}
const events = (abi) => abi.filter((x) => x.type === 'event').map((e) => `${e.name}(${(e.inputs ?? []).map(param).join(', ')})`);
function Sigs({ abi, names }) {
    const lines = names.map((n) => sig(abi, n)).filter((x) => !!x);
    return _jsx(Code, { title: "from the ABI of this build", children: lines.join('\n') });
}
// ------------------------------------------------------------------------------------------- content
export default function Builders() {
    const d = useDeployment();
    const p = useProtocol();
    const m = d.manifest;
    const a = m.addresses;
    const c = m.constants;
    const base = typeof location !== 'undefined' ? location.origin + location.pathname.replace(/[^/]*$/, '') : 'https://pquantum.xyz/';
    const cAbiFile = m.testnetVariants ? 'TestnetCollection.json' : 'Collection.json';
    const hAbiFile = m.testnetVariants ? 'TestnetHook.json' : 'Hook.json';
    const live = useReadContract({ address: d.hook.address, abi: d.hook.abi, functionName: 'poolKey', chainId: d.chainId, query: { staleTime: Infinity } });
    const key = live.data;
    const cAbi = d.collection.abi;
    const hasOwed = !!sig(cAbi, 'owed');
    const rows = [
        ['Collection (ERC-721, mining, rent, burn)', d.collection.address, cAbiFile],
        ['Token PQ (ERC-20 + EIP-2612 permit)', d.token.address, 'Token.json'],
        ['Hook (Uniswap v4 hook, treasury, buyback)', d.hook.address, hAbiFile],
        ['Renderer (on-chain tokenURI)', a.renderer, 'Renderer.json'],
        ['Primes (the prime table as contract code)', a.primes],
        ['Uniswap v4 PoolManager', a.poolManager],
    ];
    return (_jsxs(_Fragment, { children: [_jsx(H, { id: "b-contracts", children: "For builders: contracts and ABIs" }), _jsxs("p", { children: ["Everything is permissionless: no API key, no allowlist, no account with this site. The mainnet contracts have no owner, admin, pause, proxy or setter", m.testnetVariants ? '; this testnet deployment uses the testnet variants, which add one sweep function for a fixed address' : '', ". Any frontend, bot or contract can call them directly."] }), _jsxs("p", { children: [d.network.name, ", chain id ", d.chainId, ". Index events from block ", formatInt(m.fromBlock), " (just before the deployment)."] }), _jsx("div", { className: "table-wrap", children: _jsxs("table", { className: "table stackable small", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { scope: "col", children: "Contract" }), _jsx("th", { scope: "col", children: "Address" }), _jsx("th", { scope: "col", children: "ABI" })] }) }), _jsx("tbody", { children: rows.map(([name, addr, abi]) => (_jsxs("tr", { children: [_jsx("td", { "data-label": "Contract", children: name }), _jsx("td", { "data-label": "Address", children: _jsxs("span", { className: "row nowrap-gap", children: [_jsx(AddressLink, { address: addr, full: true }), _jsx(CopyButton, { text: addr })] }) }), _jsx("td", { "data-label": "ABI", children: abi ? _jsx("a", { href: `abi/${abi}`, download: true, children: abi }) : '–' })] }, name))) })] }) }), _jsx("p", { children: "Files served by this site, generated from the same build as the addresses above:" }), _jsx(Code, { title: "urls", children: [
                    `${base}deployments/${d.chainId}.json   # addresses, constants, pool key, deployment block`,
                    `${base}abi/Collection.json`,
                    `${base}abi/TestnetCollection.json      # Collection + sweep (testnets)`,
                    `${base}abi/Hook.json`,
                    `${base}abi/TestnetHook.json            # Hook + sweep (testnets)`,
                    `${base}abi/Token.json`,
                    `${base}abi/Renderer.json`,
                ].join('\n') }), _jsx("p", { className: "small muted", children: "Take addresses from this page, the manifest file or a block explorer you trust, and check the chain id. Never from a link someone sent you." }), _jsx(H, { id: "b-mining", children: "Mining from your own code" }), _jsxs("p", { children: ["Notation: H(w\u2081, \u2026, w\u2098) = keccak256(abi.encode(w\u2081, \u2026, w\u2098)) with every word 32 bytes (no packed encoding); U(x) reads 32 bytes as a big-endian integer. Tags are keccak256 of ASCII strings. p = the prime for the level: exactly ", _jsx("em", { children: "level" }), " bits, p \u2261 3 (mod 4), readable with primeOf(level)."] }), _jsx(Code, { title: "lock derivation (SPEC 5)", children: `TAG_ROOT = keccak256("lock.v1.root")   TAG_B = keccak256("lock.v1.b")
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
P = hashToCurve(TAG_P)` }), _jsx("p", { children: "Only some counters give a usable curve. Try counter = 0, 1, 2, \u2026 and keep the first whose group order n passes the contract's checks. The contract does not count points; you submit n and it verifies, in this order:" }), _jsx(Code, { title: "what mint checks (SPEC 6, 7)", children: `1. n is odd and n != p
2. Hasse: t = |n - (p + 1)|, u = t >> 1, r = t & 1;  u < 2^128 and u*(u + r) < p
3. embedding degree: p^i mod n != 1 for i = 1..32
4. n is prime: Miller-Rabin, 16 rounds, bases a_i = 2 + (U(H(TAG_MR, n, i)) mod (n - 3)),
   TAG_MR = keccak256("lock.v1.mr")        (isPrime(n) is a public view of exactly this)
5. n*G = O
6. 0 < k < n and k*G == P                  (else BadSolution)
   commit = H(keccak256("lock.v1.commit"), root, k)` }), _jsx("p", { children: "So k is the discrete logarithm of P to the base G, the unique k in [1, n \u2212 1] with k\u00B7G = P. Practical recipe: skip curves with a 2-torsion point (x\u00B3 \u2212 3x + b has a root mod p, about 2/3 of them), count the rest by baby-step giant-step over the Hasse interval, keep the first prime order that passes the checks above, and also run your own strong primality test on n. Expect roughly 1.6 \u00D7 level counters per lock; the search is a small fraction of the solve from 54 bits up." }), _jsx("p", { children: "Solve with Pollard's rho with distinguished points (many parallel walks; this site's miner uses an additive walk with 2048 precomputed jump points, the negation map and fruitless-cycle escapes). The expected work is about \u221A(\u03C0\u00B7n/4) group operations, so +2 bits doubles it. The time is random with a long tail: plan for 1.7 \u00D7 the mean at the 90th percentile." }), _jsx("div", { className: "table-wrap", children: _jsxs("table", { className: "table small", style: { maxWidth: 640 }, children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { scope: "col", children: "Level" }), _jsx("th", { scope: "col", children: "Expected ops" }), _jsx("th", { scope: "col", children: "1 thread" }), _jsx("th", { scope: "col", children: "12 threads" })] }) }), _jsx("tbody", { children: [[54, '1.2e8', '7 s', '0.9 s'], [56, '2.4e8', '15 s', '1.9 s'], [58, '4.8e8', '29 s', '3.8 s'], [60, '9.5e8', '58 s', '7.5 s'], [64, '3.8e9', '3.9 min', '30 s'], [72, '6.1e10', '1.4 h', '12 min'], [80, '9.7e11', '23 h', '3.2 h']].map((r) => (_jsxs("tr", { children: [_jsxs("td", { children: [r[0], " bits"] }), _jsx("td", { children: r[1] }), _jsx("td", { children: r[2] }), _jsx("td", { children: r[3] })] }, r[0]))) })] }) }), _jsx("p", { className: "small muted", children: "Means from measured WebAssembly rates on an Apple M6 laptop (16.4 M ops/s on one thread and 126.5 M on 12 up to 64 bits; 11.9 M and 84.9 M from 65 to 96 bits). WebGPU together with WebAssembly workers reached about 860 M ops/s at 62 bits on the same machine. Your hardware will differ." }), _jsx("h3", { children: "Submitting" }), _jsx(Sigs, { abi: cAbi, names: ['mint'] }), _jsxs("ul", { children: [_jsx("li", { children: "Selector 0x20895295. Send value = mintPrice() exactly (WrongPayment otherwise)." }), _jsx("li", { children: "The lock is bound to msg.sender. The NFT goes to the sender; a relayer or batching contract cannot mint for someone else (the lock would be a different curve, BadOrder). A smart-contract wallet can mint for itself if the lock is derived for the wallet's address, the call comes from the wallet, and it can hold ERC-721 tokens (no receiver callback is made)." }), _jsx("li", { children: "Accepted when 240 \u00D7 level \u2265 currentLevel() at the time of the mint, i.e. level \u2265 requiredBits(). A larger lock is accepted too. Solutions never expire: a lock that is too small now becomes valid as the level decays." }), _jsx("li", { children: "Each (miner, serial) can be minted once (serialUsed). Serials are free-form; 0, 1, 2, \u2026 is cheapest." }), _jsx("li", { children: "One mint per block (OneMintPerBlock). If another mint takes the block, keep the solution and send again." }), _jsx("li", { children: "Read first: requiredBits(), currentLevel(), mintPrice(), serialUsed(miner, serial); cross-check your derivation with lockRoot(\u2026) and lockOf(\u2026), which return the root and (p, b, Gx, Gy, Px, Py) for any inputs." })] }), _jsx(Sigs, { abi: cAbi, names: ['requiredBits', 'currentLevel', 'levelAt', 'floorBits', 'levelState', 'mintPrice', 'priceOf', 'serialUsed', 'primeOf', 'lockRoot', 'lockOf', 'isPrime'] }), _jsx(Code, { title: "pseudocode", children: `level  = requiredBits()                     // or larger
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
    gas = the node's estimate + headroom` }), _jsx("h3", { children: "Worked example (test vector)" }), _jsx("p", { children: "From the project's lock test vectors (level 54, chain id 1, collection 0x00000000000000000000000000000000000c0117, which is a test value, not a deployment). Recomputed for this page with viem; your implementation should reproduce every line." }), _jsx(Code, { title: "lock vector, level 54", children: `chainId    1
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
commit     0xa704d72ebcf7d9c1951e726ca3ef0063721439ff3743c5d87aeb7e4d2818a3ad` }), _jsx(H, { id: "b-reading", children: "Reading state" }), _jsx("p", { children: "All of these are views; batch them with Multicall3 (0xcA11bde05977b3631167028862bE2a173976CA11) to save round trips." }), _jsx("h3", { children: "Epochs, price, level" }), _jsx(Sigs, { abi: cAbi, names: ['totalMinted', 'totalBurned', 'totalSupply', 'currentEpoch', 'epochOf', 'epochSize', 'createdBefore', 'mintPrice', 'requiredBits'] }), _jsx("h3", { children: "Rent" }), _jsx(Sigs, { abi: cAbi, names: ['claimable', 'claim', 'claimMany', 'owed', 'totalOwed', 'withdrawOwed', 'withdrawOwedTo'] }), hasOwed ? (_jsx("p", { className: "small", children: "Rent that cannot be delivered to an owner (a contract that refuses ETH) is credited to owed(account) instead of reverting; the account withdraws it with withdrawOwed()." })) : null, _jsx("h3", { children: "Burn" }), _jsx(Sigs, { abi: cAbi, names: ['canBurn', 'burnReward', 'burnRewardAt', 'burn'] }), _jsx("p", { className: "small", children: "A burn needs a later NFT to exist and 10 minutes since the mint (canBurn returns readyAt). It pays the unclaimed rent and mints burnReward PQ." }), _jsx("h3", { children: "Seed, reveal, metadata" }), _jsx(Sigs, { abi: cAbi, names: ['revealStatus', 'reveal', 'revealMany', 'seedOf', 'commitOf', 'mintedAt', 'mintBlock', 'levelOf', 'tokenURI', 'contractURI'] }), _jsx("p", { className: "small", children: "revealStatus: 0 = not revealable yet, 1 = reveal() works now, 2 = revealed. tokenURI is fully on-chain: a data:application/json;base64 URI whose image is a data:image/svg+xml;base64 SVG, 7 to 16 KB, nothing hosted anywhere. As an eth_call it costs about 0.5 to 1.7 million gas (SPEC), so use a node whose eth_call gas cap allows that." }), _jsx("h3", { children: "Events worth indexing" }), _jsx(Code, { title: `Collection (${cAbiFile})`, children: events(cAbi).join('\n') }), _jsx(Code, { title: `Hook (${hAbiFile})`, children: events(d.hook.abi).join('\n') }), _jsx(Code, { title: "Token (Token.json)", children: events(d.token.abi).join('\n') }), _jsx("p", { className: "small muted", children: "Mined is emitted after the payment to the hook, so other events of the same transaction can precede it in the log." }), _jsx(H, { id: "b-frontend", children: "Running your own frontend" }), _jsx("p", { children: "This site is a static app with no backend. Another frontend needs only an Ethereum RPC endpoint (any provider; the call types used are eth_call, eth_getLogs, eth_estimateGas, eth_blockNumber, eth_getTransactionReceipt), the manifest and the ABIs above. Transactions go straight from the user's wallet to the contracts; no server of this project is involved." }), _jsxs("ul", { children: [_jsx("li", { children: "Gas: always use the node's estimate plus headroom (this site adds 50 % for mints and 25 % for everything else). Do not hard-code gas: storage creation is priced differently between networks (Sepolia already runs the Glamsterdam repricing, where the same calls cost several times more)." }), _jsx("li", { children: "Take contract addresses only from a source you trust (the manifest of a build you verified), and check the chain id before every transaction." }), _jsx("li", { children: "Show the user the target, value and calldata before asking for a signature, and simulate with eth_call first." }), _jsx("li", { children: "Nothing here needs a signature over a message or a token approval. Never attach ETH to approve or transfer calls (since v1.2 they revert with WrongPayment if you do)." })] }), _jsx(H, { id: "b-pool", children: "Token and pool" }), _jsxs("p", { children: ["PQ: ", _jsx("span", { className: "mono break", children: d.token.address }), " ", _jsx(CopyButton, { text: d.token.address }), ", 18 decimals, EIP-2612 permit. The market is one Uniswap v4 pool with the hook. ETH is currency0 (the zero address); PoolKey, read live from the hook's poolKey() and from the manifest:"] }), _jsx(Code, { title: "PoolKey", children: [
                    `currency0   ${key?.[0] ?? m.pool.currency0}`,
                    `currency1   ${key?.[1] ?? m.pool.currency1}`,
                    `fee         ${key?.[2] ?? m.pool.fee}            // LP fee 0; the hook takes its fee in ETH`,
                    `tickSpacing ${key?.[3] ?? m.pool.tickSpacing}`,
                    `hooks       ${key?.[4] ?? m.pool.hooks}`,
                    `poolId      ${m.pool.poolId}`,
                    key ? '// read from hook.poolKey() just now' : '// from the manifest (live read pending)',
                ].join('\n') }), _jsxs("ul", { children: [_jsxs("li", { children: ["Fee: ", c.feeBps / 100, " % of the ETH side of every swap, taken by the hook. At the opening it starts at ", c.decayStartBps / 100, " % and falls linearly to ", c.feeBps / 100, " % within ", c.decayWindowSeconds, " seconds."] }), _jsxs("li", { children: ["Opening: anyone calls openPool() on the hook once ", formatInt(c.tradingOpensAt), " NFTs exist", p.data ? _jsxs(_Fragment, { children: [" (", formatInt(p.data.totalMinted), " now", p.data.launched ? ', the pool is open' : '', ")"] }) : null, ". It seeds one full-range position at", ' ', Number(c.launchPriceWei) / 1e18, " ETH per PQ", m.testnetVariants ? ' (permanent on mainnet; the testnet sweep can remove it)' : ', which cannot be removed', "."] }), _jsx("li", { children: "Routers: bound trades by amounts, not by a price limit (sqrtPriceLimitX96). A swap with exact ETH specified pays the fee on the specified amount even if a price limit stops it early." })] }), _jsxs("ul", { children: [_jsx("li", { children: "Royalties (ERC-2981) are paid to the hook. Send them with a plain call that forwards gas, or as WETH; a payer that uses Solidity transfer or send (2,300 gas) cannot pay the hook, and depending on the payer the sale fails or the royalty is skipped." }), _jsx("li", { children: "The buyback queue is not guaranteed price support: inside one block its limits hold, but a large queue can be captured by trading across many blocks (the gain comes out of the queue, never out of a user's balance)." })] }), _jsx(Sigs, { abi: d.hook.abi, names: ['openPool', 'launched', 'tradingOpen', 'tradingSince', 'currentFee', 'feeAt', 'poolKey', 'launchReserve', 'queue', 'capNow', 'buyback'] }), _jsx(H, { id: "b-status", children: "Risks and status" }), _jsxs("ul", { children: [_jsx("li", { children: "The contracts have had two security reviews during development (SPEC v1.2 implements their fixes) but no audit by an external firm. Use them at your own risk." }), _jsx("li", { children: "Accepted risk: whoever builds the block after a mint can choose that token's seed, and so its traits (art and rarity only; no ETH at risk)." }), _jsx("li", { children: d.network.testnet ? 'These are testnet addresses. Mainnet addresses will be published on this page when the contracts are deployed there.' : 'These are the mainnet addresses.' }), _jsx("li", { children: "Nothing can be changed after deployment, including mistakes." })] })] }));
}
