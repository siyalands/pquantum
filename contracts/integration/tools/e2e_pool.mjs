#!/usr/bin/env node
// The market side of a deployment on a LOCAL anvil fork, through Uniswap's own contracts on that fork: the
// Universal Router, the V4 Quoter, StateView and Permit2 (addresses from Uniswap's deployment pages, code checked
// on the fork before use). Buys and sells, exact-in and exact-out, the 5 % ETH-side fee and its 25/75 split, the
// buyback queue with its per-block cap and its 1 % price limit, burn and mint after the opening, royalties, the
// pull-payment path, and what an external venue needs to list the pool.
//
// It only talks to an anvil node on this machine (unlocked dev accounts, impersonation, time control) and refuses
// anything else. No key is read or used.
//
//   E2E_RPC_URL    http://127.0.0.1:<port> of the anvil fork                  (default http://127.0.0.1:8545)
//   E2E_MANIFEST   path of the deployment manifest                            (required)
//   E2E_OPEN=1     call openPool() first when the pool is not open yet (needs totalMinted >= the gate)
//   E2E_OUT        optional path of a JSON file with the venue data and the gas table
//
//   E2E_MANIFEST=deployments/11155111.json E2E_OPEN=1 node tools/e2e_pool.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { viem, abiOf, K, epochOf, splitAtMint, burnRewardAt, feeAt, createdBefore, makeSolver, mintArgs, fmtEth, Report, ANVIL_ADDRESSES, rpc as rawRpc } from './e2e_common.mjs';

const url = process.env.E2E_RPC_URL ?? 'http://127.0.0.1:8545';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url)) { console.error('e2e_pool: E2E_RPC_URL must be an anvil node on this machine'); process.exit(2); }
if (!process.env.E2E_MANIFEST) { console.error('e2e_pool: set E2E_MANIFEST'); process.exit(2); }
const manifest = JSON.parse(readFileSync(process.env.E2E_MANIFEST, 'utf8'));
const rpc = (m, p) => rawRpc(url, m, p);
try { await rpc('anvil_nodeInfo'); } catch { console.error('e2e_pool: the node is not anvil'); process.exit(2); }

// Uniswap v4 deployments (docs.uniswap.org, "v4 deployments"); Permit2 has the same address everywhere.
const UNISWAP = {
  1: { poolManager: '0x000000000004444c5dc75cB358380D2e3dE08A90', universalRouter: '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af', quoter: '0x52F0E24D1c21C8A0cB1e5a5dD6198556BD9E1203', stateView: '0x7fFE42C4a5DEeA5b0feC41C94C136Cf115597227' },
  11155111: { poolManager: '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543', universalRouter: '0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b', quoter: '0x61B3f2011A92d183C7dbaDBdA940a7555Ccf9227', stateView: '0xE1Dd9c3fA50EDB962E442f60DfBc432e24537E4C' },
};
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const U = UNISWAP[manifest.chainId];
if (!U) { console.error(`e2e_pool: no Uniswap v4 addresses for chain ${manifest.chainId}`); process.exit(2); }

const pc = viem.createPublicClient({ transport: viem.http(url) });
const testnet = manifest.testnetVariants !== false;
const C = { address: manifest.addresses.collection, abi: abiOf(testnet ? 'TestnetCollection' : 'Collection') };
const H = { address: manifest.addresses.hook, abi: abiOf(testnet ? 'TestnetHook' : 'Hook') };
const T = { address: manifest.addresses.token, abi: abiOf('Token') };
const A = viem.parseAbi;
const ROUTER = { address: U.universalRouter, abi: A(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable']) };
const QUOTER = { address: U.quoter, abi: A([
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
  'struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }',
  'function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)',
  'function quoteExactOutputSingle(QuoteExactSingleParams params) returns (uint256 amountIn, uint256 gasEstimate)',
]) };
const VIEW = { address: U.stateView, abi: A(['function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)', 'function getLiquidity(bytes32 poolId) view returns (uint128)']) };
const P2 = { address: PERMIT2, abi: A(['function approve(address token, address spender, uint160 amount, uint48 expiration)']) };
const WETH = { address: manifest.addresses.weth, abi: A(['function deposit() payable', 'function transfer(address to, uint256 amount) returns (bool)', 'function balanceOf(address) view returns (uint256)']) };

const rd = (c, functionName, args = [], blockNumber) => pc.readContract({ ...c, functionName, args, ...(blockNumber !== undefined ? { blockNumber } : {}) });
const R = new Report();
const gasTable = [];
const hex = (n) => '0x' + BigInt(n).toString(16);
const ETH = '0x0000000000000000000000000000000000000000';
const [deployer, , , , , opener, trader, donor, seller, spare] = ANVIL_ADDRESSES;
const enc = viem.encodeAbiParameters;
const call = (c, functionName, args = []) => viem.encodeFunctionData({ abi: c.abi, functionName, args });
const events = (c, rc, eventName) => viem.parseEventLogs({ abi: c.abi, logs: rc.logs, eventName }).map((l) => l.args);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

let now = Number((await pc.getBlock()).timestamp);
const BLOCK = 12;
async function receipt(hash) { for (;;) { const r = await pc.getTransactionReceipt({ hash }).catch(() => null); if (r) return r; } }
/** One transaction in a block of its own, `dt` seconds after the previous block. Any address can send (impersonation). */
async function send(from, to, data, { value = 0n, dt = BLOCK, gas = 3_000_000, what = null, estimate = false } = {}) {
  let est = null;
  if (estimate) est = BigInt(await rpc('eth_estimateGas', [{ from, to, data, value: hex(value) }]).catch(() => 0));
  now += dt;
  await rpc('evm_setNextBlockTimestamp', [now]);
  if (!ANVIL_ADDRESSES.some((a) => same(a, from))) await rpc('anvil_impersonateAccount', [from]);
  const rc = await receipt(await rpc('eth_sendTransaction', [{ from, to, data, value: hex(value), gas: hex(gas) }]));
  rc.fee = rc.gasUsed * rc.effectiveGasPrice;
  if (what) gasTable.push({ what, gasUsed: Number(rc.gasUsed), estimate: est === null ? null : Number(est), status: rc.status });
  return rc;
}
/** Several transactions in ONE block, in the given order. */
async function sameBlock(txs) {
  await rpc('evm_setAutomine', [false]);
  const hashes = [];
  try {
    let tip = 50n;
    for (const t of txs) {
      if (!ANVIL_ADDRESSES.some((a) => same(a, t.from))) await rpc('anvil_impersonateAccount', [t.from]);
      hashes.push(await rpc('eth_sendTransaction', [{ from: t.from, to: t.to, data: t.data, value: hex(t.value ?? 0n), gas: hex(t.gas ?? 3_000_000), maxPriorityFeePerGas: hex(tip * 10n ** 9n), maxFeePerGas: hex(200n * 10n ** 9n) }]));
      tip -= 5n; // anvil orders a block by tip
    }
    now += BLOCK;
    await rpc('evm_setNextBlockTimestamp', [now]);
    await rpc('anvil_mine', [1]);
  } finally { await rpc('evm_setAutomine', [true]); }
  const out = [];
  for (const h of hashes) { const rc = await receipt(h); rc.fee = rc.gasUsed * rc.effectiveGasPrice; out.push(rc); }
  return out;
}
const revertName = async (from, c, functionName, args = []) => {
  try { await pc.simulateContract({ ...c, functionName, args, account: from }); return null; } catch (e) {
    let x = e; while (x) { if (x.data?.errorName) return x.data.errorName; x = x.cause; }
    return String(e.shortMessage ?? e.message).slice(0, 80);
  }
};

// ------------------------------------------------------------------------------------------- pool + router encoding
const keyOf = async () => { const k = await rd(H, 'poolKey'); return { currency0: k[0], currency1: k[1], fee: k[2], tickSpacing: k[3], hooks: k[4] }; };
const KEY_T = { type: 'tuple', components: [{ name: 'currency0', type: 'address' }, { name: 'currency1', type: 'address' }, { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' }] };
const SWAP_T = [{ type: 'tuple', components: [{ ...KEY_T, name: 'poolKey' }, { name: 'zeroForOne', type: 'bool' }, { name: 'amount', type: 'uint128' }, { name: 'limit', type: 'uint128' }, { name: 'hookData', type: 'bytes' }] }];
const ACT = { SWAP_EXACT_IN_SINGLE: '06', SWAP_EXACT_OUT_SINGLE: '08', SETTLE_ALL: '0c', TAKE_ALL: '0f' };
const CMD = { V4_SWAP: '10', SWEEP: '04' };
const pair = (currency, amount) => enc([{ type: 'address' }, { type: 'uint256' }], [currency, amount]);
/**
 * Universal Router calldata for one swap on the pool.
 *   buy  (ETH -> PQ): zeroForOne = true;  sell (PQ -> ETH): zeroForOne = false
 *   exactIn:  amount = input,  limit = minimum output      exactOut: amount = output, limit = maximum input
 * A buy for an exact PQ amount sends `limit` ETH and sweeps the unused part back to `recipient`.
 */
function routerCall(key, { buy, exactIn, amount, limit, recipient, deadline }) {
  const tokenIn = buy ? key.currency0 : key.currency1;
  const tokenOut = buy ? key.currency1 : key.currency0;
  const swap = enc(SWAP_T, [{ poolKey: key, zeroForOne: buy, amount, limit, hookData: '0x' }]);
  const actions = '0x' + (exactIn ? ACT.SWAP_EXACT_IN_SINGLE : ACT.SWAP_EXACT_OUT_SINGLE) + ACT.SETTLE_ALL + ACT.TAKE_ALL;
  const params = [swap, pair(tokenIn, exactIn ? amount : limit), pair(tokenOut, exactIn ? limit : amount)];
  const v4 = enc([{ type: 'bytes' }, { type: 'bytes[]' }], [actions, params]);
  const sweepBack = buy && !exactIn;
  const commands = '0x' + CMD.V4_SWAP + (sweepBack ? CMD.SWEEP : '');
  const inputs = sweepBack ? [v4, enc([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], [ETH, recipient, 0n])] : [v4];
  return { to: ROUTER.address, data: call(ROUTER, 'execute', [commands, inputs, BigInt(deadline)]), value: buy ? (exactIn ? amount : limit) : 0n };
}
const quoteCall = (key, { buy, exactIn, amount }) => ({ to: QUOTER.address, data: call(QUOTER, exactIn ? 'quoteExactInputSingle' : 'quoteExactOutputSingle', [{ poolKey: key, zeroForOne: buy, exactAmount: amount, hookData: '0x' }]) });
async function quote(key, q) {
  const { result } = await pc.simulateContract({ ...QUOTER, functionName: q.exactIn ? 'quoteExactInputSingle' : 'quoteExactOutputSingle', args: [{ poolKey: key, zeroForOne: q.buy, exactAmount: q.amount, hookData: '0x' }] });
  return result[0];
}

const hookState = async (bn) => {
  const [queue, projectDue, totals, cap, capState, hBal, supply] = await Promise.all([rd(H, 'queue', [], bn), rd(H, 'projectDue', [], bn), rd(H, 'totals', [], bn), rd(H, 'capNow', [], bn), rd(H, 'capState', [], bn), pc.getBalance({ address: H.address, blockNumber: bn }), rd(T, 'totalSupply', [], bn)]);
  return { queue, projectDue, funded: totals[0], fees: totals[1], spentOnBuyback: totals[2], tokenBurned: totals[3], projectPaid: totals[4], cap, capState, hBal, supply };
};
const mulDiv = (a, b, c) => (a * b) / c;

let exit = 0;
const venue = {};
let solver = null;
try {
  // ------------------------------------------------------------------------------------------ 0. Uniswap on the fork
  for (const [name, addr] of Object.entries({ ...U, permit2: PERMIT2 })) {
    const code = await pc.getCode({ address: addr });
    R.check('uniswap', `${name} has code on the fork`, !!code && code.length > 2, `${addr}, ${code ? (code.length - 2) / 2 : 0} bytes`);
  }
  R.check('uniswap', 'the hook was deployed against this PoolManager', same(await rd(H, 'POOL_MANAGER'), U.poolManager), U.poolManager);

  const gate = await rd(H, 'TRADING_OPENS_AT');
  const minted0 = await rd(C, 'totalMinted');
  const key = await keyOf();
  const poolId = viem.keccak256(enc([KEY_T], [key]));
  const [LAUNCH_PRICE, INIT_SQRT, FEE_BPS, SHIFT_Q96, CAP_DIVISOR, PROJECT] = await Promise.all([rd(H, 'LAUNCH_PRICE'), rd(H, 'INIT_SQRT_PRICE_X96'), rd(H, 'FEE_BPS'), rd(H, 'SHIFT_Q96'), rd(H, 'CAP_DIVISOR'), rd(H, 'PROJECT')]);
  R.check('pool', 'pool key = (ETH, PQ, fee 0, tick spacing 60, hook); poolId = keccak256(abi.encode(key))', same(key.currency0, ETH) && same(key.currency1, T.address) && key.fee === 0 && key.tickSpacing === 60 && same(key.hooks, H.address) && (!manifest.pool?.poolId || manifest.pool.poolId === poolId), poolId);

  // ------------------------------------------------------------------------------------------ 1. opening
  let launched = await rd(H, 'launched');
  if (!launched) {
    R.check('open', 'before the opening: a swap through the router reverts, a quote reverts', (await pc.call({ account: trader, ...routerCall(key, { buy: true, exactIn: true, amount: 10n ** 15n, limit: 0n, recipient: trader, deadline: now + 3600 }) }).then(() => false, () => true)) && (await quote(key, { buy: true, exactIn: true, amount: 10n ** 15n }).then(() => false, () => true)), 'pool not initialised');
    if (minted0 < gate) R.check('open', 'openPool before the gate reverts TradingClosed', (await revertName(opener, H, 'openPool')) === 'TradingClosed', `${minted0} of ${gate} minted`);
    if (process.env.E2E_OPEN !== '1' || minted0 < gate) throw new Error(`the pool is not open (minted ${minted0} of ${gate}); set E2E_OPEN=1 once the gate is reached`);
    const [reserve, supplyBefore] = await Promise.all([rd(H, 'launchReserve'), rd(T, 'totalSupply')]);
    const rc = await send(opener, H.address, call(H, 'openPool'), { what: 'openPool()', estimate: true, gas: 6_000_000 });
    const L = events(H, rc, 'Launched')[0];
    const Tt = (reserve * 10n ** 18n) / LAUNCH_PRICE;
    const [supplyAfter, queue, used, liq, since] = await Promise.all([rd(T, 'totalSupply'), rd(H, 'queue'), rd(H, 'launchEthUsed'), rd(H, 'launchLiquidity'), rd(H, 'tradingSince')]);
    R.check('open', 'openPool() by an account that is not the deployer', rc.status === 'success' && !!L, `gas ${rc.gasUsed}, estimate ${gasTable.at(-1).estimate}`);
    R.check('open', 'launch PQ = reserve / LAUNCH_PRICE (rounding dust burned)', L.tokenUsed <= Tt && Tt - L.tokenUsed < 10n ** 6n && supplyAfter - supplyBefore === L.tokenUsed, `reserve ${fmtEth(reserve)} ETH -> T ${fmtEth(Tt)} PQ, used ${fmtEth(L.tokenUsed)}, supply ${fmtEth(supplyAfter)}`);
    R.check('open', 'the whole reserve is in the pool; the dust is the first queue', L.ethUsed === used && reserve - used === queue && reserve - used < 10n ** 6n, `ETH used ${fmtEth(used)}, dust ${reserve - used} wei`);
    R.check('open', 'liquidity of the event = launchLiquidity() = the pool\'s liquidity', L.liquidity === liq && (await rd(VIEW, 'getLiquidity', [poolId])) === liq, String(liq));
    R.check('open', 'tradingSince = block time of the opening', Number(since) === now, String(since));
    R.check('open', 'a second openPool reverts AlreadyLaunched', (await revertName(opener, H, 'openPool')) === 'AlreadyLaunched', '');
    // launch fee decay, on real swaps: +12 s and +24 s after the opening
    for (const [dt, want] of [[12, 4100n], [12, 3200n]]) {
      const x = 10n ** 15n;
      const q = await pc.simulateContract({ ...QUOTER, functionName: 'quoteExactInputSingle', args: [{ poolKey: key, zeroForOne: true, exactAmount: x, hookData: '0x' }], blockOverrides: { time: BigInt(now + dt) } }).then((r) => r.result[0], () => null);
      const tx = routerCall(key, { buy: true, exactIn: true, amount: x, limit: 0n, recipient: trader, deadline: now + 3600 });
      const rb = await send(trader, tx.to, tx.data, { value: x, dt, what: `buy during the launch decay (+${now + dt - Number(since)} s)` });
      const fee = events(H, rb, 'FeeTaken')[0];
      R.check('open', `buy ${now - Number(since)} s after the opening pays ${Number(want) / 100} %`, rb.status === 'success' && fee?.amount === (x * want) / 10000n && (await rd(H, 'feeAt', [BigInt(now)])) === want, `fee ${fmtEth(fee?.amount ?? 0n)} ETH of ${fmtEth(x)}${q !== null ? ', quote at that time available' : ''}`);
    }
    launched = true;
  }
  const since = Number(await rd(H, 'tradingSince'));
  const table = [[0, 5000], [1, 4925], [12, 4100], [24, 3200], [30, 2750], [36, 2300], [48, 1400], [59, 575], [60, 500], [3600, 500]];
  const got = await Promise.all(table.map(([s]) => rd(H, 'feeAt', [BigInt(since + s)])));
  R.check('fee', 'feeAt over the 60 s launch window equals the SPEC 15.5 table', table.every(([s, bps], i) => Number(got[i]) === bps && feeAt(since + s, since) === bps), table.map(([s], i) => `+${s}s ${got[i]}`).join(', '));
  if (now < since + 61) { now = since + 61; }

  const liq = await rd(H, 'launchLiquidity');
  const slot0 = await rd(VIEW, 'getSlot0', [poolId]);
  R.check('pool', 'StateView: liquidity = launchLiquidity, LP fee 0', (await rd(VIEW, 'getLiquidity', [poolId])) === liq && slot0[3] === 0, `sqrtPriceX96 ${slot0[0]}, tick ${slot0[1]}, protocol fee ${slot0[2]}`);
  const priceWeiPerPQ = (s) => (K.Q96 * K.Q96 * 10n ** 18n) / (s * s); // wei of ETH per whole PQ
  console.log(`pool ${poolId}: price ${fmtEth(priceWeiPerPQ(slot0[0]))} ETH/PQ (launch ${fmtEth(LAUNCH_PRICE)}), ETH depth ${fmtEth((liq * K.Q96) / slot0[0])}, cap ${fmtEth(await rd(H, 'capNow'))} ETH per block`);

  // ------------------------------------------------------------------------------------------ 2. swaps through the router
  /** Runs one router swap in its own block and checks it against the quote and the fee rules. */
  async function swap(name, who, o) {
    const f = BigInt(await rd(H, 'feeAt', [BigInt(now + BLOCK)]));
    const q = await quote(key, o);
    const limit = o.exactIn ? (o.buy ? 0n : 0n) : q; // exact-out: the quote is the maximum input
    const tx = routerCall(key, { ...o, limit: o.exactIn ? q : limit, recipient: who, deadline: now + 3600 });
    const before = await hookState();
    const [e0, p0] = await Promise.all([pc.getBalance({ address: who }), rd(T, 'balanceOf', [who])]);
    const sqrt0 = (await rd(VIEW, 'getSlot0', [poolId]))[0];
    const rc = await send(who, tx.to, tx.data, { value: tx.value, what: name, estimate: true });
    const [e1, p1] = await Promise.all([pc.getBalance({ address: who }), rd(T, 'balanceOf', [who])]);
    const after = await hookState();
    const dEth = e1 - e0 + rc.fee; // > 0: received
    const dPq = p1 - p0;
    const fee = events(H, rc, 'FeeTaken')[0];
    const bb = events(H, rc, 'BoughtAndBurned')[0];
    let okAmounts, feeWant, detail;
    if (o.buy && o.exactIn) { okAmounts = dEth === -o.amount && dPq === q; feeWant = (o.amount * f) / 10000n; detail = `${fmtEth(o.amount)} ETH -> ${fmtEth(dPq)} PQ`; }
    else if (!o.buy && o.exactIn) { okAmounts = dPq === -o.amount && dEth === q; const gross = q + (fee?.amount ?? 0n); feeWant = (gross * f + 9999n) / 10000n; detail = `${fmtEth(o.amount)} PQ -> ${fmtEth(dEth)} ETH`; }
    else if (o.buy) { okAmounts = dPq === o.amount && dEth === -q; const inPool = q - (fee?.amount ?? 0n); feeWant = (inPool * 10000n + (10000n - f) - 1n) / (10000n - f) - inPool; detail = `${fmtEth(-dEth)} ETH -> ${fmtEth(o.amount)} PQ`; }
    else { okAmounts = dEth === o.amount && dPq === -q; feeWant = (o.amount * 10000n + (10000n - f) - 1n) / (10000n - f) - o.amount; detail = `${fmtEth(-dPq)} PQ -> ${fmtEth(o.amount)} ETH`; }
    R.check('swap', `${name}: executes through the Universal Router; amounts equal the V4Quoter quote`, rc.status === 'success' && okAmounts, `${detail}; gas ${rc.gasUsed}`);
    R.check('swap', `${name}: fee ${Number(f) / 100} % on the ETH side, taken by the hook`, !!fee && fee.buying === o.buy && fee.amount === feeWant, `fee ${fmtEth(fee?.amount ?? 0n)} ETH`);
    if (fee) {
      const share = (fee.amount * K.PROJECT_BPS) / 10000n;
      const spent = bb?.spent ?? 0n;
      R.check('swap', `${name}: fee split 25 % project / 75 % buyback queue`, after.projectDue - before.projectDue === share && after.queue === before.queue + fee.amount - share - spent && after.funded - before.funded === fee.amount, `project +${fmtEth(share)}, queue ${fmtEth(before.queue)} -> ${fmtEth(after.queue)}${bb ? `, buyback in the swap spent ${fmtEth(spent)} and burned ${fmtEth(bb.burned)} PQ` : ', no buyback in this swap'}`);
      const limitSqrt = mulDiv(sqrt0, SHIFT_Q96, K.Q96);
      const cap = (liq * K.Q96) / sqrt0 / CAP_DIVISOR;
      const sqrt1 = (await rd(VIEW, 'getSlot0', [poolId]))[0];
      R.check('swap', `${name}: in-swap buyback within the per-block cap and the 1 % price limit`, bb ? bb.spent <= cap && bb.spent <= before.queue + fee.amount - share && sqrt1 >= limitSqrt && after.supply === before.supply - bb.burned : after.supply === before.supply, bb ? `spent ${fmtEth(bb.spent)} of cap ${fmtEth(cap)}; price moved ${(Number(((sqrt0 * sqrt0 - sqrt1 * sqrt1) * 1000000n) / (sqrt1 * sqrt1)) / 10000).toFixed(4)} % in the block` : (sqrt1 <= limitSqrt ? 'skipped: the trade itself already moved the price more than 1 %' : 'skipped: nothing queued'));
    }
    return { rc, q, dEth, dPq, fee, bb };
  }
  // approvals for selling: PQ -> Permit2 -> Universal Router (the standard router flow)
  for (const who of [trader, seller]) {
    await send(who, T.address, call(T, 'approve', [PERMIT2, 2n ** 256n - 1n]), { what: who === trader ? 'PQ.approve(Permit2)' : null });
    await send(who, PERMIT2, call(P2, 'approve', [T.address, ROUTER.address, 2n ** 160n - 1n, 2 ** 47]), { what: who === trader ? 'Permit2.approve(PQ, Universal Router)' : null });
  }
  const b1 = await swap('buy, exact ETH in (0.002 ETH)', trader, { buy: true, exactIn: true, amount: 2n * 10n ** 15n });
  await swap('buy, exact ETH in (0.05 ETH, moves the price > 1 %)', trader, { buy: true, exactIn: true, amount: 5n * 10n ** 16n });
  await swap('sell, exact PQ in', trader, { buy: false, exactIn: true, amount: b1.dPq / 2n });
  await swap('buy, exact PQ out (250 PQ)', trader, { buy: true, exactIn: false, amount: 250n * 10n ** 18n });
  await swap('sell, exact ETH out (0.001 ETH)', trader, { buy: false, exactIn: false, amount: 10n ** 15n });
  // slippage protection is the router's: a minimum above the quote must revert the whole swap
  {
    const x = 10n ** 15n;
    const q = await quote(key, { buy: true, exactIn: true, amount: x });
    const tx = routerCall(key, { buy: true, exactIn: true, amount: x, limit: q + 1n, recipient: trader, deadline: now + 3600 });
    R.check('swap', 'a buy whose minimum output is 1 unit above the quote reverts', await pc.call({ account: trader, ...tx }).then(() => false, () => true), 'amount limits work; no price limit is needed');
  }

  // ------------------------------------------------------------------------------------------ 3. queue, cap, price limit
  const gift = 10n ** 18n;
  const s0 = await hookState();
  const rg = await send(donor, H.address, '0x', { value: gift, what: 'ETH sent to the hook (gift / ETH royalty)' });
  const s1 = await hookState();
  R.check('queue', 'ETH sent to the hook: 25 % project, 75 % queue', rg.status === 'success' && s1.projectDue - s0.projectDue === gift / 4n && s1.queue - s0.queue === gift - gift / 4n && events(H, rg, 'Funded')[0]?.amount === gift, `queue ${fmtEth(s1.queue)} ETH = ${(Number((s1.queue * 10000n) / ((liq * K.Q96) / slot0[0])) / 100).toFixed(1)} % of the pool's ETH`);
  let okCap = true, okPrice = true, okBurn = true, binds = 0;
  const lines = [];
  for (let i = 0; i < 6; i++) {
    const a = await hookState();
    const sqrtA = (await rd(VIEW, 'getSlot0', [poolId]))[0];
    const cap = (liq * K.Q96) / sqrtA / CAP_DIVISOR;
    // capNow() read on the pending block is the cap the next block will use; read on the newest block it is still
    // that block's own cap when the hook was touched in it (SPEC 15.6)
    const capView = await pc.readContract({ ...H, functionName: 'capNow', blockTag: 'pending' });
    const rb = await send(spare, H.address, call(H, 'buyback'), { what: i === 0 ? 'buyback() (public, one block)' : null, estimate: i === 0 });
    const ev = events(H, rb, 'BoughtAndBurned')[0];
    const b = await hookState();
    const sqrtB = (await rd(VIEW, 'getSlot0', [poolId]))[0];
    const limit = mulDiv(sqrtA, SHIFT_Q96, K.Q96);
    okCap &&= rb.status === 'success' && !!ev && capView === cap && ev.spent <= cap && a.queue - b.queue === ev.spent;
    okPrice &&= sqrtB >= limit;
    okBurn &&= !!ev && a.supply - b.supply === ev.burned && b.tokenBurned - a.tokenBurned === ev.burned;
    if (sqrtB === limit) binds++;
    lines.push(`${fmtEth(ev?.spent ?? 0n).slice(0, 9)} (cap ${fmtEth(cap).slice(0, 8)})`);
  }
  R.check('queue', 'six blocks of buyback(): each spends at most capNow() = pool ETH depth / 125', okCap, lines.join(', '));
  R.check('queue', 'each block moves the price at most 1 % (the limit binds from a standing start)', okPrice && binds === 6, `${binds} of 6 blocks stopped exactly at blockStartSqrt * SHIFT`);
  R.check('queue', 'bought PQ is burned: totalSupply falls by the amount of the event', okBurn, `supply ${fmtEth((await hookState()).supply)} PQ`);
  // one block: a sell first (price falls), then the buyback may spend up to the cap; a second buyback adds nothing
  {
    const a = await hookState();
    const sqrtA = (await rd(VIEW, 'getSlot0', [poolId]))[0];
    const cap = (liq * K.Q96) / sqrtA / CAP_DIVISOR;
    const have = await rd(T, 'balanceOf', [trader]);
    const sell = routerCall(key, { buy: false, exactIn: true, amount: have, limit: 0n, recipient: trader, deadline: now + 3600 });
    const [r1, r2, r3] = await sameBlock([{ from: trader, to: sell.to, data: sell.data }, { from: spare, to: H.address, data: call(H, 'buyback') }, { from: donor, to: H.address, data: call(H, 'buyback') }]);
    const all = [r1, r2, r3].flatMap((r) => events(H, r, 'BoughtAndBurned'));
    const spent = all.reduce((x, e) => x + e.spent, 0n);
    const b = await hookState();
    R.check('queue', 'one block with a large sell first: the buybacks of the block spend exactly the cap, then stop', r1.status === 'success' && r2.status === 'success' && r3.status === 'success' && r1.blockNumber === r3.blockNumber && spent === cap && b.capState[1] === cap && all.length >= 1, `sold ${fmtEth(have)} PQ; ${all.length} buyback(s) spent ${fmtEth(spent)} = cap ${fmtEth(cap)}; later calls in the block: no event`);
    R.check('queue', 'the cap is fixed at the block-start price (capState)', b.capState[2] === sqrtA && a.queue + ((events(H, r1, 'FeeTaken')[0].amount * 3n) / 4n) - spent - b.queue <= 1n, `blockStartSqrt ${b.capState[2]}`);
  }

  // ------------------------------------------------------------------------------------------ 4. mint and burn after the opening
  solver = await makeSolver();
  const priceEpoch0 = BigInt(manifest.constants.priceEpoch0Wei);
  const minters = [ANVIL_ADDRESSES[1], ANVIL_ADDRESSES[2]];
  for (const miner of minters) {
    const total = await rd(C, 'totalMinted');
    const id = total + 1n;
    const e = epochOf(id);
    const dt = 4200; // long idle: the floor relief applies
    const bits = Number(((await rd(C, 'levelAt', [BigInt(now + dt)])) + 239n) / 240n);
    let serial = 5000n; while (await rd(C, 'serialUsed', [miner, serial])) serial++;
    const sol = await solver.solve({ chainId: manifest.chainId, collection: C.address, miner, level: bits, serial });
    const [acc, live] = await Promise.all([rd(C, 'accPerToken'), rd(C, 'liveEligible')]);
    const burnedPrev = e > 0 && id === createdBefore(e) + 1n ? await rd(C, 'burnedInEpoch', [BigInt(e - 1)]) : 0n;
    const m = splitAtMint({ id, priceEpoch0, accPerToken: acc, liveEligible: live, burnedInPrevEpoch: burnedPrev });
    const a = await hookState();
    const rc = await send(miner, C.address, call(C, 'mint', mintArgs(sol)), { value: m.price, dt, what: `mint #${id} after the opening${m.joined ? ' (first of its epoch)' : ''}`, estimate: false });
    const b = await hookState();
    const funded = events(H, rc, 'Funded')[0];
    const share = (m.toHook * K.PROJECT_BPS) / 10000n;
    R.check('after', `mint #${id} (epoch ${e}, ${bits} bits, ${fmtEth(m.price)} ETH) after the opening`, rc.status === 'success' && (await rd(C, 'accPerToken')) === m.acc && funded?.amount === m.toHook, `gas ${rc.gasUsed}`);
    R.check('after', `mint #${id}: hook share goes 25 % project / 75 % queue; the mint itself does not trade`, b.projectDue - a.projectDue === share && b.queue - a.queue === m.toHook - share && events(H, rc, 'BoughtAndBurned').length === 0, `hook +${fmtEth(m.toHook)} ETH`);
  }
  {
    // burn an old token and the newest-but-one, then sell the PQ
    const total = await rd(C, 'totalMinted');
    const ids = [total - 1n];
    for (let id = 200n; id < 260n && ids.length < 2; id++) if (await rd(C, 'ownerOf', [id]).then((o) => !same(o, ANVIL_ADDRESSES[9]), () => false)) ids.push(id);
    for (const id of ids) {
      const owner = await rd(C, 'ownerOf', [id]);
      const [reward, rent, pq0, e0] = await Promise.all([rd(C, 'burnReward', [id]), rd(C, 'claimable', [id]), rd(T, 'balanceOf', [owner]), pc.getBalance({ address: owner })]);
      const rc = await send(owner, C.address, call(C, 'burn', [id]), { dt: 700, what: `burn #${id} after the opening (epoch ${epochOf(id)} of ${epochOf(total)})`, estimate: true });
      const ev = events(C, rc, 'Burned')[0];
      R.check('after', `burn #${id} (epoch ${epochOf(id)}) after the opening: PQ = burnReward, rent settled`, rc.status === 'success' && reward === burnRewardAt(id, total) && ev?.reward === reward && (await rd(T, 'balanceOf', [owner])) - pq0 === reward && (await pc.getBalance({ address: owner })) - e0 + rc.fee === rent, `${fmtEth(reward)} PQ + ${fmtEth(rent)} ETH rent; gas ${rc.gasUsed}`);
      if (id === ids[0]) {
        await send(owner, T.address, call(T, 'approve', [PERMIT2, 2n ** 256n - 1n]));
        await send(owner, PERMIT2, call(P2, 'approve', [T.address, ROUTER.address, 2n ** 160n - 1n, 2 ** 47]));
        await swap(`sell the ${fmtEth(reward)} PQ of a burn`, owner, { buy: false, exactIn: true, amount: reward });
      }
    }
  }

  // ------------------------------------------------------------------------------------------ 5. royalties
  {
    const [receiver, amount] = await rd(C, 'royaltyInfo', [1n, 10n ** 18n]);
    R.check('royalty', 'royaltyInfo: 5 % to the hook', same(receiver, H.address) && amount === (10n ** 18n * BigInt(manifest.constants.royaltyBps)) / 10000n, `${fmtEth(amount)} ETH on a 1 ETH sale`);
    const a = await hookState();
    await send(seller, WETH.address, call(WETH, 'deposit'), { value: amount });
    await send(seller, WETH.address, call(WETH, 'transfer', [H.address, amount]));
    const rc = await send(spare, H.address, call(H, 'unwrapRoyalties'), { what: 'unwrapRoyalties() (a WETH royalty)', estimate: true });
    const b = await hookState();
    R.check('royalty', 'a royalty paid in WETH is unwrapped by anyone and split 25/75', rc.status === 'success' && b.projectDue - a.projectDue === amount / 4n && b.queue - a.queue === amount - amount / 4n && (await rd(WETH, 'balanceOf', [H.address])) === 0n, `${fmtEth(amount)} WETH -> project +${fmtEth(amount / 4n)}, queue +${fmtEth(amount - amount / 4n)}`);
  }

  // ------------------------------------------------------------------------------------------ 6. pull payments
  {
    // an owner that is a contract and refuses ETH: code that always reverts
    const refuser = '0x00000000000000000000000000000000be7ec7ed';
    await rpc('anvil_setCode', [refuser, '0x60006000fd']);
    await rpc('anvil_setBalance', [refuser, hex(10n ** 18n)]);
    const ids = [];
    for (let id = 300n; id < 400n && ids.length < 2; id++) { const o = await rd(C, 'ownerOf', [id]).catch(() => null); if (o && (await rd(C, 'claimable', [id])) > 0n) { await send(o, C.address, call(C, 'transferFrom', [o, refuser, id])); ids.push(id); } }
    const [due0, due1] = await Promise.all(ids.map((id) => rd(C, 'claimable', [id])));
    const cBal = await pc.getBalance({ address: C.address });
    const r1 = await send(refuser, C.address, call(C, 'claim', [ids[0]]), { what: 'claim() by an owner that refuses ETH (credited)', estimate: true });
    R.check('credit', 'claim by a contract that refuses ETH succeeds: RentDeferred, owed(owner) = the rent, no ETH leaves', r1.status === 'success' && events(C, r1, 'RentDeferred')[0]?.amount === due0 && (await rd(C, 'owed', [refuser])) === due0 && (await pc.getBalance({ address: C.address })) === cBal && (await rd(C, 'totalOwed')) >= due0, `${fmtEth(due0)} ETH credited`);
    const pq0 = await rd(T, 'balanceOf', [refuser]);
    const reward = await rd(C, 'burnReward', [ids[1]]);
    const r2 = await send(refuser, C.address, call(C, 'burn', [ids[1]]), { dt: 700, what: 'burn() by an owner that refuses ETH (rent credited)' });
    const owed = await rd(C, 'owed', [refuser]);
    R.check('credit', 'burn by the same owner: PQ minted, the rent is credited too', r2.status === 'success' && (await rd(T, 'balanceOf', [refuser])) - pq0 === reward && owed === due0 + due1, `${fmtEth(reward)} PQ; owed ${fmtEth(owed)} ETH`);
    R.check('credit', 'withdrawOwed() to the refusing owner itself reverts TransferFailed; withdrawOwedTo(0) too', (await revertName(refuser, C, 'withdrawOwed')) === 'TransferFailed' && (await revertName(refuser, C, 'withdrawOwedTo', [ETH])) === 'TransferFailed', '');
    R.check('credit', 'nobody else can take the credit', (await revertName(spare, C, 'withdrawOwed')) !== null && (await rd(C, 'owed', [spare])) === 0n, `withdrawOwed() by a stranger: ${await revertName(spare, C, 'withdrawOwed')}`);
    const to = '0x000000000000000000000000000000000000e2e2';
    const t0 = await pc.getBalance({ address: to });
    const r3 = await send(refuser, C.address, call(C, 'withdrawOwedTo', [to]), { what: 'withdrawOwedTo(address)', estimate: true });
    R.check('credit', 'withdrawOwedTo(another address) pays the whole credit there', r3.status === 'success' && (await pc.getBalance({ address: to })) - t0 === owed && (await rd(C, 'owed', [refuser])) === 0n && events(C, r3, 'OwedWithdrawn')[0]?.amount === owed, `${fmtEth(owed)} ETH`);
  }

  // ------------------------------------------------------------------------------------------ 7. project share, solvency
  {
    const a = await hookState();
    const p0 = await pc.getBalance({ address: PROJECT });
    const rc = await send(spare, H.address, call(H, 'withdrawProject'), { what: 'withdrawProject()', estimate: true });
    R.check('project', 'withdrawProject() by anyone pays projectDue to PROJECT', rc.status === 'success' && (await pc.getBalance({ address: PROJECT })) - p0 === a.projectDue && (await rd(H, 'projectDue')) === 0n && a.projectDue > 0n, `${fmtEth(a.projectDue)} ETH to ${PROJECT}`);
    const bn = await pc.getBlockNumber();
    const total = Number(await rd(C, 'totalMinted', [], bn));
    let rent = 0n;
    for (let i = 1; i <= total; i += 250) for (const v of await Promise.all(Array.from({ length: Math.min(250, total - i + 1) }, (_, j) => rd(C, 'claimable', [BigInt(i + j)], bn)))) rent += v;
    const [cBal, hookDue, totalOwed, used] = await Promise.all([pc.getBalance({ address: C.address, blockNumber: bn }), rd(C, 'hookDue', [], bn), rd(C, 'totalOwed', [], bn), rd(H, 'launchEthUsed', [], bn)]);
    const b = await hookState(bn);
    R.check('solvency', 'collection ETH >= rent owed + credited + hookDue', cBal >= rent + hookDue + totalOwed, `balance ${fmtEth(cBal)}, owed ${fmtEth(rent + hookDue + totalOwed)}, dust ${cBal - rent - hookDue - totalOwed} wei`);
    R.check('solvency', 'hook ETH >= queue + project share; funded = queue + project + buybacks + paid + launch', b.hBal >= b.queue + b.projectDue && b.funded === b.queue + b.projectDue + b.spentOnBuyback + b.projectPaid + used, `balance ${fmtEth(b.hBal)}, queue ${fmtEth(b.queue)}, spent on buyback ${fmtEth(b.spentOnBuyback)}, PQ burned ${fmtEth(b.tokenBurned)}`);
  }

  // ------------------------------------------------------------------------------------------ 8. for an external venue
  {
    const x = 10n ** 16n;
    const out = await quote(key, { buy: true, exactIn: true, amount: x });
    const minOut = (out * 99n) / 100n;
    const deadline = now + 1800;
    const buyTx = routerCall(key, { buy: true, exactIn: true, amount: x, limit: minOut, recipient: trader, deadline });
    const p0 = await rd(T, 'balanceOf', [trader]);
    const rc = await send(trader, buyTx.to, buyTx.data, { value: buyTx.value, what: 'venue example: buy 0.01 ETH with a 1 % minimum' });
    const gotPq = (await rd(T, 'balanceOf', [trader])) - p0;
    R.check('venue', 'the example calldata below executes on the fork as written', rc.status === 'success' && gotPq === out, `0.01 ETH -> ${fmtEth(gotPq)} PQ`);
    const sellAmt = gotPq;
    const outEth = await quote(key, { buy: false, exactIn: true, amount: sellAmt });
    const s = await rd(VIEW, 'getSlot0', [poolId]);
    Object.assign(venue, {
      chainId: manifest.chainId,
      poolManager: U.poolManager, universalRouter: U.universalRouter, quoter: U.quoter, stateView: U.stateView, permit2: PERMIT2,
      poolKey: { currency0: key.currency0, currency1: key.currency1, fee: key.fee, tickSpacing: key.tickSpacing, hooks: key.hooks },
      poolId,
      token: { address: T.address, symbol: 'PQ', decimals: 18 },
      hookPermissionBits: '0x' + Number(await rd(H, 'HOOK_FLAGS')).toString(16),
      notes: [
        'currency0 is native ETH (address zero); a buy is zeroForOne = true. LP fee is 0; the hook takes its fee in ETH (feeAt(timestamp) bps: 500 after the first 60 s) through beforeSwap/afterSwap return deltas, so quote with the V4Quoter (it runs the hook) rather than from pool math alone.',
        'hookData is ignored (send 0x). Bound a trade by amounts, not by sqrtPriceLimitX96: with a price limit that stops the swap early, exact-ETH swaps still pay the fee on the specified amount.',
        'Liquidity is one full-range position owned by the hook and can never change; no one else can add liquidity (beforeAddLiquidity reverts).',
        'Any swap may carry a buyback swap by the hook in afterSwap (try/catch, never blocks the trade): +80-135k gas on the first eligible swap of a block.',
      ],
      state: { sqrtPriceX96: String(s[0]), tick: s[1], liquidity: String(liq), priceWeiPerPQ: String(priceWeiPerPQ(s[0])), feeBps: Number(await rd(H, 'currentFee')) },
      examples: {
        quoteBuy: { ...quoteCall(key, { buy: true, exactIn: true, amount: x }), call: 'V4Quoter.quoteExactInputSingle((poolKey, true, 0.01 ETH, 0x))', resultPQ: String(out) },
        swapBuy: { to: buyTx.to, value: String(buyTx.value), data: buyTx.data, call: 'UniversalRouter.execute(0x10 V4_SWAP: [SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL], deadline)', minOutPQ: String(minOut), deadline, executedOnFork: rc.transactionHash, gasUsed: Number(rc.gasUsed) },
        quoteSell: { ...quoteCall(key, { buy: false, exactIn: true, amount: sellAmt }), call: 'V4Quoter.quoteExactInputSingle((poolKey, false, amount PQ, 0x))', resultWei: String(outEth) },
        swapSell: { ...(({ to, data }) => ({ to, data }))(routerCall(key, { buy: false, exactIn: true, amount: sellAmt, limit: (outEth * 99n) / 100n, recipient: trader, deadline })), value: '0', needs: 'PQ.approve(Permit2, amount) and Permit2.approve(PQ, UniversalRouter, amount, expiration) by the seller' },
      },
    });
  }
} catch (e) {
  R.check('run', 'completed', false, String(e?.stack ?? e).split('\n').slice(0, 3).join(' ').slice(0, 400));
  exit = 1;
} finally { await solver?.close().catch(() => {}); await rpc('evm_setAutomine', [true]).catch(() => {}); }

console.log('\ngas (one transaction per block; estimate = eth_estimateGas on the fork right before)');
for (const g of gasTable) console.log(`  ${g.what.padEnd(64)} used ${String(g.gasUsed).padStart(8)}${g.estimate ? `  estimate ${String(g.estimate).padStart(8)}` : ''}  ${g.status}`);
R.print();
if (venue.poolId) {
  console.log('\nfor an external venue');
  console.log(JSON.stringify({ ...venue, examples: Object.fromEntries(Object.entries(venue.examples).map(([k, v]) => [k, { ...v, data: v.data.slice(0, 74) + '…' }])) }, null, 1));
}
if (process.env.E2E_OUT) writeFileSync(process.env.E2E_OUT, JSON.stringify({ venue, gas: gasTable, rows: R.rows }, null, 1));
process.exit(exit || (R.failed ? 1 : 0));
