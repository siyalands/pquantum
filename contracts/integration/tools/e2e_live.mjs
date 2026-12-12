#!/usr/bin/env node
// End-to-end self-check of a PQuantum deployment with real transactions: a small, cheap scenario that mines
// real locks with the project's miner, mints, reveals, compares tokenURI with the JS reference renderer byte
// for byte, checks the rent numbers against the SPEC formulas, claims, transfers, burns and checks solvency.
// Written for the Sepolia deployment (testnet); it refuses chain id 1.
//
//   E2E_RPC_URL=<https url> E2E_MANIFEST=deployments/11155111.json E2E_KEYS=<key1>,<key2>[,<key3>] \
//     node tools/e2e_live.mjs
//
// Everything is read from environment variables. No file is read for keys, no key is ever printed or written.
//
//   E2E_RPC_URL       JSON-RPC endpoint (required)
//   E2E_MANIFEST      path of the deployment manifest (required), e.g. deployments/11155111.json
//   E2E_KEYS          2 or 3 private keys, comma-separated (required unless DRY_RUN=1 with E2E_ADDRESSES)
//   E2E_ADDRESSES     DRY_RUN=1 only: addresses to simulate from instead of keys
//   DRY_RUN=1         eth_call / eth_estimateGas only; nothing is signed or sent
//   MAX_SPEND_ETH     hard cap on value + fees over all accounts (default 0.01). The plan is priced before the
//                     first transaction and the run stops cleanly if it does not fit or a balance is too low
//   E2E_MINTS         mints in total (default 10; the last one is sent after the burn)
//   E2E_MAX_BITS      never mine a lock above this size; wait for the level to fall instead
//                     (default START_BITS + 6)
//   E2E_MAX_FEE_GWEI  cap on maxFeePerGas (default 2)
//   E2E_ANVIL=1       the RPC is a local anvil: waiting is replaced by evm_increaseTime / anvil_mine
//
// Exit code: 0 all checks passed; 1 a check failed; 2 it could not run (configuration, budget, balance).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  viem, viemAccounts, miner as M, abiOf, sleep, K, epochOf, epochSize, createdBefore, priceOf, splitAtMint, burnRewardAt,
  makeSolver, mintArgs, loadTerminal, decodeTokenUri, fmtEth, Report, rpc,
} from './e2e_common.mjs';

const env = process.env;
const stop = (msg) => { console.error(`e2e_live: ${msg}`); process.exit(2); };
const DRY = env.DRY_RUN === '1' || env.DRY_RUN === 'true';
const ANVIL = env.E2E_ANVIL === '1';
if (!env.E2E_RPC_URL) stop('set E2E_RPC_URL');
if (!env.E2E_MANIFEST) stop('set E2E_MANIFEST (path of deployments/<chain id>.json)');
const RPC = env.E2E_RPC_URL;
const manifest = JSON.parse(readFileSync(resolve(env.E2E_MANIFEST), 'utf8'));
if (manifest.dryRun) stop('the manifest is a dry-run manifest');
const parseEth = (s, name) => { try { return viem.parseEther(String(s)); } catch { return stop(`${name} is not a number of ETH`); } };
const MAX_SPEND = parseEth(env.MAX_SPEND_ETH ?? '0.01', 'MAX_SPEND_ETH');
const MINTS = Number(env.E2E_MINTS ?? 10);
if (!Number.isInteger(MINTS) || MINTS < 3 || MINTS > 200) stop('E2E_MINTS must be an integer from 3 to 200');
const MAX_FEE = viem.parseGwei(String(env.E2E_MAX_FEE_GWEI ?? '2'));

// ---------------------------------------------------------------------------------------------- accounts
let accounts; // [{ address, account? }]
{
  const keys = (env.E2E_KEYS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (keys.length) {
    if (keys.length < 2 || keys.length > 3) stop('E2E_KEYS must hold 2 or 3 keys');
    try {
      accounts = keys.map((k) => { const account = viemAccounts.privateKeyToAccount(k.startsWith('0x') ? k : `0x${k}`); return { address: account.address, account }; });
    } catch { stop('E2E_KEYS: a key is malformed (expected 32 bytes of hex)'); }
  } else if (DRY && env.E2E_ADDRESSES) {
    accounts = env.E2E_ADDRESSES.split(',').map((s) => ({ address: viem.getAddress(s.trim()) }));
    if (accounts.length < 2 || accounts.length > 3) stop('E2E_ADDRESSES must hold 2 or 3 addresses');
  } else stop('set E2E_KEYS (2 or 3 comma-separated private keys)');
  if (new Set(accounts.map((a) => a.address)).size !== accounts.length) stop('the accounts must be different');
}
const names = ['A', 'B', 'C'];
accounts.forEach((a, i) => { a.name = names[i]; });

// ---------------------------------------------------------------------------------------------- clients
// E2E_RPC_URL may list several endpoints (comma-separated). Public endpoints fail in passing ("resource not found",
// 429, limits); every error that is not an execution revert is retried on the next endpoint with a short pause.
const RPCS = RPC.split(',').map((u) => u.trim()).filter(Boolean);
let rpcId = 0;
const transport = viem.custom({
  async request({ method, params }) {
    let last;
    for (let attempt = 0; attempt < 8; attempt++) {
      const url = RPCS[attempt % RPCS.length];
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }), signal: AbortSignal.timeout(60_000) });
        const body = await res.json();
        if (body.error) {
          const e = Object.assign(new Error(body.error.message ?? 'rpc error'), { code: body.error.code, data: body.error.data });
          const revert = body.error.code === 3 || body.error.data !== undefined || /revert/i.test(String(body.error.message));
          const known = /already known|nonce too low|replacement transaction/i.test(String(body.error.message));
          if (revert || known) throw Object.assign(e, { final: true });
          throw e;
        }
        return body.result;
      } catch (e) {
        if (e.final) throw e;
        last = e;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    throw last;
  },
}, { retryCount: 0 });
const rpcAny = (method, params = []) => transport({ chain: undefined, retryCount: 0 }).request({ method, params });
const chainId = Number(await rpcAny('eth_chainId'));
if (chainId === 1) stop('chain id 1: this script is for testnets');
if (chainId !== manifest.chainId) stop(`the RPC is chain ${chainId}, the manifest is for chain ${manifest.chainId}`);
const chain = { id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: RPCS } } };
const pc = viem.createPublicClient({ chain, transport });
for (const a of accounts) if (a.account) a.wallet = viem.createWalletClient({ chain, transport, account: a.account });

const A = manifest.addresses;
const cAbi = abiOf(manifest.testnetVariants ? 'TestnetCollection' : 'Collection');
const hAbi = abiOf(manifest.testnetVariants ? 'TestnetHook' : 'Hook');
const tAbi = abiOf('Token');
const C = { address: A.collection, abi: cAbi };
const H = { address: A.hook, abi: hAbi };
const T = { address: A.token, abi: tAbi };
const PRICE0 = BigInt(manifest.constants.priceEpoch0Wei);
const START_BITS = manifest.constants.startBits;
const MAX_BITS = Number(env.E2E_MAX_BITS ?? START_BITS + 6);
const rd = (c, functionName, args = [], blockNumber) => pc.readContract({ ...c, functionName, args, ...(blockNumber !== undefined ? { blockNumber } : {}) });
const R = new Report();
const terminal = loadTerminal();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const TAG_SEED = viem.keccak256(viem.toHex('lock.v1.seed')); // SPEC 4.2

// ---------------------------------------------------------------------------------------------- time
const blockNumber = async () => BigInt(await rpcAny('eth_blockNumber')); // never cached
async function head() { const b = await pc.getBlock({ blockNumber: await blockNumber() }); return { number: b.number, timestamp: Number(b.timestamp), baseFee: b.baseFeePerGas ?? 0n }; }
async function waitSeconds(s, why) {
  if (s <= 0) return;
  log(`waiting ${s} s: ${why}`);
  if (ANVIL) { await rpcAny('evm_increaseTime', [s]); await rpcAny('anvil_mine', [1]); return; }
  const target = (await head()).timestamp + s;
  while ((await head()).timestamp < target) await sleep(4000);
}
async function waitBlock(n, why) {
  if ((await blockNumber()) >= n) return;
  log(`waiting for block ${n}: ${why}`);
  for (;;) {
    const b = await blockNumber();
    if (b >= n) return;
    if (ANVIL) await rpcAny('anvil_mine', [Number(n - b)]); else await sleep(4000);
  }
}

// ---------------------------------------------------------------------------------------------- state
async function snap(atBlock) {
  const bn = atBlock ?? (await blockNumber());
  const [totalMinted, totalBurned, accPerToken, liveEligible, hookDue, totalOwed, levelState, cBal, hBal, launched, launchReserve, queue, projectDue, totals, supply, block] = await Promise.all([
    rd(C, 'totalMinted', [], bn), rd(C, 'totalBurned', [], bn), rd(C, 'accPerToken', [], bn), rd(C, 'liveEligible', [], bn), rd(C, 'hookDue', [], bn), rd(C, 'totalOwed', [], bn),
    rd(C, 'levelState', [], bn), pc.getBalance({ address: A.collection, blockNumber: bn }), pc.getBalance({ address: A.hook, blockNumber: bn }),
    rd(H, 'launched', [], bn), rd(H, 'launchReserve', [], bn), rd(H, 'queue', [], bn), rd(H, 'projectDue', [], bn), rd(H, 'totals', [], bn), rd(T, 'totalSupply', [], bn),
    pc.getBlock({ blockNumber: bn }),
  ]);
  return { bn, ts: Number(block.timestamp), totalMinted, totalBurned, accPerToken, liveEligible, hookDue, totalOwed, storedLevel: Number(levelState[0]), lastMintTime: Number(levelState[1]), lastMintBlock: levelState[2], cBal, hBal, launched, launchReserve, queue, projectDue, totals, supply };
}
const levelNow = (s, t) => { const e = epochOf(s.totalMinted + 1n); return { e, units: M.currentLevel({ storedLevel: s.storedLevel, lastMintTime: s.lastMintTime, startBits: START_BITS }, e, t) }; };
const bitsOf = (units) => Math.ceil(units / K.LEVEL_UNIT);

// ---------------------------------------------------------------------------------------------- sending
let spent = 0n;
class Halt extends Error {}
async function fees() {
  const { baseFee } = await head();
  let tip = 1n;
  try { tip = BigInt(await rpcAny('eth_maxPriorityFeePerGas')); } catch { /* keep 1 wei */ }
  let maxFee = baseFee * 2n + tip;
  if (maxFee > MAX_FEE) maxFee = MAX_FEE;
  if (maxFee <= baseFee) throw new Halt(`the base fee (${baseFee} wei) is above E2E_MAX_FEE_GWEI`);
  if (tip > maxFee - baseFee) tip = maxFee - baseFee; // base + tip never exceeds the cap, so the price paid is exactly base + tip
  return { maxFeePerGas: maxFee, maxPriorityFeePerGas: tip };
}
/** Simulate, estimate, check the cap, send, wait. Returns { receipt, estimate, fee } or throws. */
async function send(step, from, c, functionName, args, value = 0n, headroomPct = 25n) {
  const call = { ...c, functionName, args, value, account: from.address };
  await pc.simulateContract(call);
  const estimate = await pc.estimateContractGas(call);
  const gas = (estimate * (100n + headroomPct)) / 100n;
  const f = await fees();
  const worst = value + gas * f.maxFeePerGas;
  if (spent + worst > MAX_SPEND) throw new Halt(`MAX_SPEND_ETH reached: ${fmtEth(spent)} ETH spent, the next transaction (${step}) could cost up to ${fmtEth(worst)} ETH`);
  const bal = await pc.getBalance({ address: from.address });
  if (bal < worst) throw new Halt(`${from.address} (${from.name}) holds ${fmtEth(bal)} ETH and needs ${fmtEth(worst)} ETH for ${step}: send it at least ${fmtEth(worst - bal)} ETH`);
  const hash = await from.wallet.writeContract({ ...call, account: from.account, gas, ...f });
  const receipt = await pc.waitForTransactionReceipt({ hash, pollingInterval: ANVIL ? 200 : 3000, timeout: 15 * 60_000 });
  // Public endpoints are load-balanced: a read sent right after the receipt can reach a node that is one block
  // behind. Wait until the endpoint itself reports a later block before any follow-up read.
  if (!ANVIL) {
    for (let i = 0; i < 40 && (await pc.getBlockNumber({ cacheTime: 0 })) < receipt.blockNumber + 2n; i++) await new Promise((r) => setTimeout(r, 3000));
    await new Promise((r) => setTimeout(r, 6000));
  }
  const fee = receipt.gasUsed * receipt.effectiveGasPrice;
  const paid = fee + (receipt.status === 'success' ? value : 0n);
  spent += paid;
  R.tx(step, hash, receipt.gasUsed, estimate, fee, receipt.status === 'success' ? value : 0n);
  log(`${step}: ${receipt.status}, gas ${receipt.gasUsed} (estimate ${estimate}), block ${receipt.blockNumber}`);
  return { receipt, estimate, fee, hash };
}
const events = (receipt, abi, eventName) => viem.parseEventLogs({ abi, logs: receipt.logs, eventName });
// DRY_RUN only: an account that is not funded yet is simulated with 1 ETH (a state override of the eth_call).
const overrideFor = (from) => (DRY && from.unfunded ? { stateOverride: [{ address: from.address, balance: 10n ** 18n }] } : {});
const revertName = async (from, c, functionName, args, value = 0n) => {
  try { await pc.simulateContract({ ...c, functionName, args, value, account: from.address, ...overrideFor(from) }); return null; } catch (e) {
    const r = e.walk?.((x) => x instanceof viem.ContractFunctionRevertedError);
    return r?.data?.errorName ?? r?.reason ?? (e.shortMessage || e.message).slice(0, 80);
  }
};

/**
 * Where `amount` of rent went in `receipt`: paid to `owner` (the collection's balance fell by it, and for a plain
 * EOA the owner's balance rose by it net of the fee) or credited (SPEC 11.6: RentDeferred, owed(owner) rose by it).
 */
async function settled(receipt, owner, amount, fee, ownerSentTx = true) {
  const b1 = receipt.blockNumber, b0 = b1 - 1n;
  const deferred = events(receipt, cAbi, 'RentDeferred').filter((e) => viem.isAddressEqual(e.args.to, owner.address)).reduce((x, e) => x + e.args.amount, 0n);
  const [c0, c1, o0, o1, e0, e1] = await Promise.all([
    pc.getBalance({ address: A.collection, blockNumber: b0 }), pc.getBalance({ address: A.collection, blockNumber: b1 }),
    rd(C, 'owed', [owner.address], b0), rd(C, 'owed', [owner.address], b1),
    pc.getBalance({ address: owner.address, blockNumber: b0 }), pc.getBalance({ address: owner.address, blockNumber: b1 }),
  ]);
  const paid = amount - deferred;
  let ok = c0 - c1 === paid && o1 - o0 === deferred;
  if (!owner.hasCode) ok = ok && e1 - e0 + (ownerSentTx ? fee : 0n) === paid;
  const how = deferred === 0n ? 'paid' : deferred === amount ? 'credited (the owner refused ETH: owed() rose, RentDeferred)' : `paid ${fmtEth(paid)}, credited ${fmtEth(deferred)}`;
  return { ok, deferred, how: how + (owner.hasCode ? '; the owner has code, its own balance is not checked' : '') };
}

// ---------------------------------------------------------------------------------------------- token checks
async function record(id) {
  const [seed, level, mintedAt, mintBlock] = await Promise.all([rd(C, 'seedOf', [id]), rd(C, 'levelOf', [id]), rd(C, 'mintedAt', [id]), rd(C, 'mintBlock', [id])]);
  return { tokenId: id.toString(), seed: seed[0], revealed: seed[1], fallbackSeed: seed[2], level: Number(level), epoch: epochOf(id), mintedAt: mintedAt.toString(), mintBlock: mintBlock.toString() };
}
async function checkUri(step, id) {
  const rec = await record(id);
  const uri = await pc.readContract({ ...C, functionName: 'tokenURI', args: [id], gas: 30_000_000n });
  let decoded = null;
  try { decoded = decodeTokenUri(uri); } catch (e) { R.check(step, `tokenURI(${id}) decodes`, false, e.message); }
  if (decoded) R.check(step, `tokenURI(${id}) decodes`, true, `${decoded.meta.name ?? ''}, ${decoded.svg.length} bytes of SVG, ${rec.revealed ? 'revealed' : 'sealed'}`);
  const local = terminal.tokenURI(rec);
  R.check(step, `tokenURI(${id}) equals the JS generator`, uri === local, uri === local ? `${uri.length} chars, byte-identical` : `differs (${uri.length} vs ${local.length} chars)`);
  return rec;
}
async function solvency(step) {
  const s = await snap();
  const total = Number(s.totalMinted);
  if (total > 20000) { R.check(step, 'collection solvency', null, `${total} tokens: sum of claimable not computed`); return; }
  let owedRent = 0n;
  for (let i = 1; i <= total; i += 200) {
    const ids = Array.from({ length: Math.min(200, total - i + 1) }, (_, j) => BigInt(i + j));
    for (const v of await Promise.all(ids.map((id) => rd(C, 'claimable', [id], s.bn)))) owedRent += v;
  }
  const need = owedRent + s.hookDue + s.totalOwed;
  R.check(step, 'collection: balance >= sum claimable + hookDue + totalOwed', s.cBal >= need, `balance ${fmtEth(s.cBal)}, owed ${fmtEth(need)}, dust ${s.cBal - need} wei`);
  R.check(step, 'hook: balance >= reserve + queue + projectDue', s.hBal >= s.launchReserve + s.queue + s.projectDue, `balance ${fmtEth(s.hBal)}, buckets ${fmtEth(s.launchReserve + s.queue + s.projectDue)}`);
  const [funded, , spentBuy, , projectPaid] = s.totals;
  const launchEthUsed = await rd(H, 'launchEthUsed', [], s.bn);
  R.eq(step, 'hook: funded == reserve + queue + projectDue + buyback + projectPaid + launchEthUsed', funded, s.launchReserve + s.queue + s.projectDue + spentBuy + projectPaid + launchEthUsed);
}

// ============================================================================================== run
const solver = await makeSolver();
let exitCode = 0;
try {
  // ------------------------------------------------------------------------------------------ 1. state
  log(`chain ${chainId}, collection ${A.collection}, ${DRY ? 'DRY RUN (nothing is sent)' : 'LIVE transactions'}${ANVIL ? ', anvil time control' : ''}`);
  for (const a of accounts) {
    const code = await pc.getCode({ address: a.address });
    a.hasCode = !!code && code.length > 2;
    log(`account ${a.name} ${a.address}: ${fmtEth(await pc.getBalance({ address: a.address }))} ETH${a.hasCode ? ' (has code)' : ''}`);
    if (a.hasCode) R.check('state', `account ${a.name} is a plain EOA`, null, `${a.address} has code (${code.startsWith('0xef0100') ? 'EIP-7702 delegation to 0x' + code.slice(8, 48) : 'a contract'}): rent sent to it runs that code and may be credited instead`);
  }
  for (const [n, addr] of [['collection', A.collection], ['hook', A.hook], ['token', A.token], ['renderer', A.renderer]]) {
    const code = await pc.getCode({ address: addr });
    R.check('state', `${n} has code`, !!code && code.length > 2, addr);
  }
  const [hookOfC, tokenOfC, startBits, mintStart, tokenOfH, collOfH] = await Promise.all([rd(C, 'HOOK'), rd(C, 'TOKEN'), rd(C, 'START_BITS'), rd(C, 'MINT_START'), rd(H, 'TOKEN'), rd(H, 'COLLECTION')]);
  R.check('state', 'wiring equals the manifest', viem.isAddressEqual(hookOfC, A.hook) && viem.isAddressEqual(tokenOfC, A.token) && viem.isAddressEqual(tokenOfH, A.token) && viem.isAddressEqual(collOfH, A.collection) && Number(startBits) === START_BITS, `START_BITS ${startBits}`);
  const s0 = await snap();
  R.check('state', 'minting has started', s0.ts >= Number(mintStart), `MINT_START ${mintStart}, head ${s0.ts}`);
  if (s0.ts < Number(mintStart)) throw new Halt(`minting opens at ${mintStart} (in ${Number(mintStart) - s0.ts} s)`);
  R.eq('state', 'mintPrice() equals priceOf(totalMinted + 1)', await rd(C, 'mintPrice', [], s0.bn), priceOf(s0.totalMinted + 1n, PRICE0));
  const lv0 = levelNow(s0, s0.ts);
  R.eq('state', 'currentLevel() equals the controller model', Number(await rd(C, 'currentLevel', [], s0.bn)), lv0.units);
  log(`totalMinted ${s0.totalMinted}, burned ${s0.totalBurned}, epoch ${lv0.e}, level ${(lv0.units / 240).toFixed(2)} bits, price ${fmtEth(priceOf(s0.totalMinted + 1n, PRICE0))} ETH, pool ${s0.launched ? 'open' : 'closed'}`);
  await solvency('state');

  // ------------------------------------------------------------------------------------------ 2. plan and budget
  const firstId = s0.totalMinted + 1n;
  const planIds = Array.from({ length: MINTS }, (_, i) => firstId + BigInt(i));
  const minterOf = (i) => accounts[i % accounts.length];
  const f0 = await fees();
  const GAS_MINT = 1_500_000n, GAS_OTHER = 400_000n; // generous planning figures (Sepolia prices state creation high)
  const need = new Map(accounts.map((a) => [a.address, 0n]));
  planIds.forEach((id, i) => need.set(minterOf(i).address, need.get(minterOf(i).address) + priceOf(id, PRICE0) + GAS_MINT * f0.maxFeePerGas));
  for (const a of accounts) need.set(a.address, need.get(a.address) + 4n * GAS_OTHER * f0.maxFeePerGas);
  const planTotal = [...need.values()].reduce((x, y) => x + y, 0n);
  log(`plan: ${MINTS} mints (ids ${firstId}..${planIds.at(-1)}), mint value ${fmtEth(planIds.reduce((x, id) => x + priceOf(id, PRICE0), 0n))} ETH, worst case with fees ${fmtEth(planTotal)} ETH, cap ${fmtEth(MAX_SPEND)} ETH`);
  R.check('plan', 'the plan fits MAX_SPEND_ETH', planTotal <= MAX_SPEND, `${fmtEth(planTotal)} of ${fmtEth(MAX_SPEND)} ETH`);
  if (planTotal > MAX_SPEND) throw new Halt(`the plan needs up to ${fmtEth(planTotal)} ETH, above MAX_SPEND_ETH = ${fmtEth(MAX_SPEND)}. Raise the cap or lower E2E_MINTS.`);
  let short = false;
  for (const a of accounts) {
    const bal = await pc.getBalance({ address: a.address });
    const n = need.get(a.address);
    R.check('plan', `balance of ${a.name}`, bal >= n, bal >= n ? `${fmtEth(bal)} ETH, needs up to ${fmtEth(n)}` : `${a.address} needs ${fmtEth(n - bal)} ETH more (has ${fmtEth(bal)}, needs ${fmtEth(n)})`);
    if (bal < n) { short = true; a.unfunded = true; console.error(`e2e_live: ${a.address} needs ${fmtEth(n - bal)} ETH more (has ${fmtEth(bal)}, needs up to ${fmtEth(n)})`); }
  }
  if (short && !DRY) throw new Halt('a balance is too low; nothing was sent');

  // ------------------------------------------------------------------------------------------ 3. mints
  const mine = []; // { id, owner, commit, mintBlock, cursorAcc }
  const serialFor = async (a) => M.nextSerial((s) => rd(C, 'serialUsed', [a.address, s]), []);
  async function solveFor(a, stepName) {
    for (;;) {
      const s = await snap();
      const { e, units } = levelNow(s, s.ts + (ANVIL ? 1 : 12));
      const bits = bitsOf(units);
      if (bits > MAX_BITS) {
        const at = M.acceptedAt(MAX_BITS, { storedLevel: s.storedLevel, lastMintTime: s.lastMintTime, startBits: START_BITS }, e, s.ts);
        if (!Number.isFinite(at)) throw new Halt(`the level (${bits} bits) never falls to E2E_MAX_BITS = ${MAX_BITS} in this epoch; raise E2E_MAX_BITS`);
        await waitSeconds(at - s.ts + 1, `level ${bits} bits is above E2E_MAX_BITS ${MAX_BITS}`);
        continue;
      }
      const serial = await serialFor(a);
      log(`${stepName}: mining a ${bits}-bit lock for ${a.name} (serial ${serial}, level ${(units / 240).toFixed(2)} bits)`);
      const sol = await solver.solve({ chainId, collection: A.collection, miner: a.address, level: bits, serial });
      log(`${stepName}: solved in ${(sol.solveMs / 1000).toFixed(1)} s, counter ${sol.counter}`);
      return sol;
    }
  }
  async function mintOne(i, a) {
    const step = `mint ${i + 1}`;
    const sol = await solveFor(a, step);
    const lock = await rd(C, 'lockOf', [a.address, sol.level, BigInt(sol.serial), BigInt(sol.counter)]);
    const derived = M.deriveLock({ chainId, collection: A.collection, miner: a.address, level: sol.level, serial: BigInt(sol.serial), counter: BigInt(sol.counter) });
    R.check(step, 'lockOf() equals the miner derivation', lock[0] === BigInt(derived.p) && lock[1] === BigInt(derived.b) && lock[2] === BigInt(derived.gx) && lock[3] === BigInt(derived.gy) && lock[4] === BigInt(derived.px) && lock[5] === BigInt(derived.py), `level ${sol.level}, counter ${sol.counter}`);
    R.check(step, 'calldata equals the ABI encoding', viem.encodeFunctionData({ abi: cAbi, functionName: 'mint', args: mintArgs(sol) }).toLowerCase() === sol.calldata.toLowerCase(), `${sol.calldata.length / 2 - 1} bytes`);
    for (let attempt = 0; attempt < 6; attempt++) {
      const price = await rd(C, 'mintPrice');
      const why = await revertName(a, C, 'mint', mintArgs(sol), price);
      if (why === 'LevelTooLow') {
        const s = await snap();
        const at = M.acceptedAt(sol.level, { storedLevel: s.storedLevel, lastMintTime: s.lastMintTime, startBits: START_BITS }, epochOf(s.totalMinted + 1n), s.ts);
        if (!Number.isFinite(at)) throw new Halt(`${step}: the ${sol.level}-bit lock is below what this epoch accepts`);
        await waitSeconds(at - s.ts + 1, `${sol.level}-bit lock not accepted yet (somebody else minted)`);
        continue;
      }
      if (why === 'OneMintPerBlock') { await waitBlock((await blockNumber()) + 1n, 'one mint per block'); continue; }
      if (why) { R.check(step, 'mint simulation', false, why); return null; }
      if (DRY) {
        const est = await pc.estimateContractGas({ ...C, functionName: 'mint', args: mintArgs(sol), value: price, account: a.address, ...overrideFor(a) });
        R.check(step, `mint simulation from ${a.name} (eth_call)`, true, `price ${fmtEth(price)} ETH, gas estimate ${est}${a.unfunded ? ' (balance overridden in the call)' : ''}`);
        return null;
      }
      const { receipt } = await send(step, a, C, 'mint', mintArgs(sol), price, 50n);
      if (receipt.status !== 'success') { log(`${step}: reverted on chain (another mint in the same block?), retrying`); continue; }
      const pre = await snap(receipt.blockNumber - 1n);
      const post = await snap(receipt.blockNumber);
      const ev = events(receipt, cAbi, 'Mined')[0]?.args;
      const id = pre.totalMinted + 1n;
      const burnedPrev = epochOf(id) > 0 ? await rd(C, 'burnedInEpoch', [BigInt(epochOf(id) - 1)], pre.bn) : 0n;
      const m = splitAtMint({ id, priceEpoch0: PRICE0, accPerToken: pre.accPerToken, liveEligible: pre.liveEligible, burnedInPrevEpoch: burnedPrev });
      R.check(step, 'Mined event', !!ev && ev.tokenId === id && viem.isAddressEqual(ev.miner, a.address) && ev.price === m.price && ev.commit === sol.commit && Number(ev.level) === sol.level, `token ${id}, price ${fmtEth(m.price)} ETH, level ${sol.level}`);
      R.check(step, 'owner and totalMinted', post.totalMinted === id && viem.isAddressEqual(await rd(C, 'ownerOf', [id]), a.address), `ownerOf(${id}) = ${a.name}`);
      const cur = M.currentLevel({ storedLevel: pre.storedLevel, lastMintTime: pre.lastMintTime, startBits: START_BITS }, m.e, post.ts);
      R.check(step, 'controller: storedLevel = currentLevel + 60', post.storedLevel === cur + K.MINT_STEP && post.lastMintTime === post.ts && Number(ev?.storedLevel) === post.storedLevel, `${cur} -> ${post.storedLevel} units`);
      R.check(step, 'rent: accPerToken and liveEligible as SPEC 11.2', post.accPerToken === m.acc && post.liveEligible === m.live, `acc +${m.acc - pre.accPerToken}, liveEligible ${m.live}${m.joined ? `, epoch ${m.joined.epoch} joined` : ''}`);
      if (m.joined) R.eq(step, `joinAcc(${m.joined.epoch})`, await rd(C, 'joinAcc', [BigInt(m.joined.epoch)], post.bn), m.joined.joinAcc);
      const toHook = m.toHook + pre.hookDue;
      const funded = events(receipt, cAbi, 'HookFunded')[0]?.args?.amount;
      R.check(step, 'hook share as SPEC 11.2 / 11.4', funded === toHook && post.hBal - pre.hBal === toHook && post.hookDue === 0n, `to hook ${fmtEth(toHook)} ETH, kept ${fmtEth(m.price - m.toHook)} ETH`);
      const share = (toHook * K.PROJECT_BPS) / 10000n;
      R.check(step, 'hook books: 25 % project, 75 % reserve or queue', post.projectDue - pre.projectDue === share && (post.launchReserve + post.queue) - (pre.launchReserve + pre.queue) >= 0n && (post.launched ? true : post.launchReserve - pre.launchReserve === toHook - share), `project +${fmtEth(share)}`);
      R.check(step, 'no pool event in a mint', events(receipt, hAbi, 'Launched').length === 0 && post.launched === pre.launched, post.launched ? 'pool open' : 'pool closed');
      const t = { id, owner: a, commit: sol.commit, mintBlock: receipt.blockNumber, cursorAcc: 0n };
      mine.push(t);
      return t;
    }
    R.check(step, 'mint', false, 'gave up after 6 attempts');
    return null;
  }

  if (DRY) {
    for (let i = 0; i < accounts.length; i++) await mintOne(i, accounts[i]);
    // tokens that already exist: art and, for tokens the accounts own, claim / burn simulations
    const total = s0.totalMinted;
    for (let id = 1n; id <= total && id <= 3n; id++) await checkUri('art', id);
    if (total > 3n) await checkUri('art', total);
    let simulated = 0;
    for (let id = total; id >= 1n && id > total - 50n; id--) {
      let owner;
      try { owner = await rd(C, 'ownerOf', [id]); } catch { continue; }
      const a = accounts.find((x) => viem.isAddressEqual(x.address, owner));
      if (!a) continue;
      const cl = await rd(C, 'claimable', [id]);
      const why = await revertName(a, C, 'claim', [id]);
      R.check('simulate', `claim(${id}) from ${a.name}`, cl > 0n ? why === null : why === 'NothingToClaim', cl > 0n ? `${fmtEth(cl)} ETH` : 'NothingToClaim, as expected');
      const [ok] = await rd(C, 'canBurn', [id]);
      const whyB = await revertName(a, C, 'burn', [id]);
      R.check('simulate', `burn(${id}) from ${a.name}`, ok ? whyB === null : whyB !== null, ok ? `would mint ${fmtEth(await rd(C, 'burnReward', [id]))} PQ` : `${whyB}, as canBurn says`);
      if (++simulated >= 3) break;
    }
    if (!simulated) R.check('simulate', 'claim / burn of owned tokens', null, 'the accounts own none of the last 50 tokens');
  } else {
    const before = MINTS - 1; // the last mint is sent after the burn
    for (let i = 0; i < before; i++) await mintOne(i, minterOf(i));
    if (mine.length < 3) throw new Halt('fewer than 3 mints succeeded; the rest of the scenario needs them');

    // ---------------------------------------------------------------------------------------- 4. reveal and art
    const last = mine.at(-1);
    await checkUri('art', last.id); // the newest token is still sealed
    R.check('art', `token ${last.id} is sealed before its reveal`, (await rd(C, 'seedOf', [last.id]))[1] === false, 'seed not fixed');
    await waitBlock(last.mintBlock + 2n, 'the block after the last mint must exist');
    const status = await Promise.all(mine.map((t) => rd(C, 'revealStatus', [t.id])));
    const pending = mine.filter((_, i) => status[i] === 1);
    R.check('reveal', 'older tokens were revealed by later mints', mine.filter((_, i) => status[i] === 2).length >= mine.length - 3, `${mine.filter((_, i) => status[i] === 2).length} of ${mine.length} already revealed, ${pending.length} revealable`);
    if (pending.length) {
      // revealMany with the pending ids and one id that is already revealed (it must be skipped, SPEC 13.3)
      const done = mine.find((_, i) => status[i] === 2);
      const ids = [...(done ? [done.id] : []), ...pending.map((t) => t.id)];
      const r2 = await send(`revealMany([${ids.join(',')}])`, accounts[1], C, 'revealMany', [ids]);
      R.check('reveal', `revealMany: ${pending.length} sealed revealed${done ? ', 1 revealed id skipped' : ''}`, r2.receipt.status === 'success' && events(r2.receipt, cAbi, 'Revealed').length === pending.length && events(r2.receipt, cAbi, 'MetadataUpdate').length === pending.length, `${pending.length} Revealed + MetadataUpdate events`);
      R.eq('reveal', `reveal(${last.id}) again reverts`, await revertName(accounts[0], C, 'reveal', [last.id]), 'AlreadyRevealed');
    } else R.check('reveal', 'revealMany', null, 'nothing left to reveal');
    for (const t of mine) {
      const rec = await checkUri('art', t.id);
      const target = await pc.getBlock({ blockNumber: t.mintBlock + 1n });
      const wantHex = viem.keccak256(viem.concat([TAG_SEED, t.commit, target.hash]));
      R.check('reveal', `seed(${t.id}) = H(TAG_SEED, commit, blockhash(mintBlock + 1))`, rec.revealed && !rec.fallbackSeed && rec.seed.toLowerCase() === wantHex.toLowerCase(), rec.seed.slice(0, 18) + '…');
    }

    // ---------------------------------------------------------------------------------------- 5. rent numbers
    const sR = await snap();
    const claimableOf = async (t, bn) => rd(C, 'claimable', [t.id], bn);
    const joinedNow = (id, total) => total > createdBefore(epochOf(id) + 1);
    let anyRent = false;
    for (const t of mine) {
      const e = epochOf(t.id);
      const got = await claimableOf(t, sR.bn);
      let want = 0n;
      if (joinedNow(t.id, sR.totalMinted)) {
        const j = await rd(C, 'joinAcc', [BigInt(e)], sR.bn);
        want = (sR.accPerToken - (t.cursorAcc > j ? t.cursorAcc : j)) / K.ACC_SCALE;
      }
      if (want > 0n) anyRent = true;
      let detail = `${fmtEth(got)} ETH`;
      let ok = got === want;
      if (ok && s0.totalBurned === 0n && sR.totalBurned === 0n && want > 0n) {
        const later = sR.totalMinted - createdBefore(e + 1); // mints since the epoch joined; nobody burned: RENT_STEP each
        ok = got === K.RENT_STEP * later;
        detail += ` = ${later} later mints x 0.000014 ETH`;
      }
      R.check('rent', `claimable(${t.id}) as SPEC 11.3`, ok, ok ? detail : `got ${got}, want ${want}`);
    }
    const byOwner = (a) => mine.filter((t) => t.owner === a);
    const a = accounts[0], b = accounts[1], c = accounts[2] ?? accounts[0];

    if (!anyRent) {
      const nextJoin = createdBefore(epochOf(mine[0].id) + 1) + 1n;
      for (const n of ['claim', 'claimMany', 'transfer keeps rent']) R.check('rent', n, null, `no token of this run earns yet: its epoch joins at mint ${nextJoin} (now ${sR.totalMinted}); raise E2E_MINTS`);
      R.eq('rent', 'claim with nothing to claim reverts', await revertName(a, C, 'claim', [byOwner(a)[0].id]), 'NothingToClaim');
    } else {
      // ---- claim (one token, account A)
      const t1 = byOwner(a)[0];
      const due1 = await claimableOf(t1);
      const r1 = await send(`claim(${t1.id})`, a, C, 'claim', [t1.id]);
      const ev1 = events(r1.receipt, cAbi, 'RentClaimed')[0]?.args;
      const st1 = await settled(r1.receipt, a, due1, r1.fee);
      R.check('claim', `claim(${t1.id}) settles exactly claimable`, r1.receipt.status === 'success' && ev1?.amount === due1 && st1.ok, `${fmtEth(due1)} ETH to ${a.name}: ${st1.how}`);
      R.eq('claim', `claimable(${t1.id}) after the claim`, await claimableOf(t1), 0n);
      R.eq('claim', 'second claim reverts', await revertName(a, C, 'claim', [t1.id]), 'NothingToClaim');
      t1.cursorAcc = await rd(C, 'accPerToken', [], r1.receipt.blockNumber);
      R.eq('claim', 'claim by a stranger reverts', await revertName(b, C, 'claim', [byOwner(a).at(-1).id]), 'NotOwnerOrApproved');

      // ---- transfer A -> B: the unclaimed rent travels with the token
      const tt = byOwner(a).find((t) => t !== t1) ?? t1;
      const dueT = await claimableOf(tt);
      const rT = await send(`transferFrom(A,B,${tt.id})`, a, C, 'transferFrom', [a.address, b.address, tt.id]);
      R.check('transfer', `token ${tt.id} moved from A to B`, rT.receipt.status === 'success' && viem.isAddressEqual(await rd(C, 'ownerOf', [tt.id]), b.address), '');
      R.eq('transfer', `claimable(${tt.id}) unchanged by the transfer`, await claimableOf(tt), dueT);
      R.eq('transfer', 'the old owner can no longer claim it', await revertName(a, C, 'claim', [tt.id]), 'NotOwnerOrApproved');
      R.eq('transfer', 'a transfer with ETH attached reverts', await revertName(b, C, 'transferFrom', [b.address, a.address, tt.id], 1n), 'WrongPayment');
      tt.owner = b;

      // ---- claimMany (account B, including the token it just received)
      const ids = byOwner(b).map((t) => t.id);
      const dues = await Promise.all(ids.map((id) => rd(C, 'claimable', [id])));
      const sum = dues.reduce((x, y) => x + y, 0n);
      const r2 = await send(`claimMany([${ids.join(',')}])`, b, C, 'claimMany', [ids]);
      const evs = events(r2.receipt, cAbi, 'RentClaimed');
      const st2 = await settled(r2.receipt, b, sum, r2.fee);
      R.check('claimMany', `claimMany of ${ids.length} settles the sum`, r2.receipt.status === 'success' && st2.ok && evs.length === dues.filter((d) => d > 0n).length && evs.reduce((x, e) => x + e.args.amount, 0n) === sum, `${fmtEth(sum)} ETH to B (${st2.how}), ${evs.length} RentClaimed events${dueT > 0n ? `, ${fmtEth(dueT)} of it earned before the transfer` : ''}`);
      const accNow = await rd(C, 'accPerToken', [], r2.receipt.blockNumber);
      for (const t of byOwner(b)) t.cursorAcc = accNow;
      R.eq('claimMany', 'everything claimed', (await Promise.all(ids.map((id) => rd(C, 'claimable', [id])))).reduce((x, y) => x + y, 0n), 0n);
    }

    // ---------------------------------------------------------------------------------------- 6. burn
    const tb = byOwner(c).find((t) => t.cursorAcc === 0n) ?? byOwner(c)[0] ?? byOwner(a)[0];
    const burner = tb.owner;
    const [, hasNext, readyAt] = await rd(C, 'canBurn', [tb.id]);
    R.check('burn', `token ${tb.id} has a later mint`, hasNext, '');
    const nowTs = (await head()).timestamp;
    if (Number(readyAt) > nowTs) {
      R.eq('burn', 'burn before BURN_DELAY reverts', await revertName(burner, C, 'burn', [tb.id]), 'TooFresh');
      await waitSeconds(Number(readyAt) - nowTs + 1, `BURN_DELAY: token ${tb.id} can be burned ${K.BURN_DELAY} s after its mint`);
    }
    const sB = await snap();
    const reward = await rd(C, 'burnReward', [tb.id], sB.bn);
    R.eq('burn', `burnReward(${tb.id}) equals the SPEC 12 formula`, reward, burnRewardAt(tb.id, sB.totalMinted));
    const rentB = await rd(C, 'claimable', [tb.id], sB.bn);
    const pqBefore = await rd(T, 'balanceOf', [burner.address]);
    const rB = await send(`burn(${tb.id})`, burner, C, 'burn', [tb.id]);
    const pre = await snap(rB.receipt.blockNumber - 1n);
    const post = await snap(rB.receipt.blockNumber);
    const rewardAtBlock = await rd(C, 'burnReward', [tb.id], pre.bn);
    const evB = events(rB.receipt, cAbi, 'Burned')[0]?.args;
    const pqGot = (await rd(T, 'balanceOf', [burner.address])) - pqBefore;
    R.check('burn', 'PQ minted to the owner equals burnReward', rB.receipt.status === 'success' && pqGot === rewardAtBlock && evB?.reward === rewardAtBlock && post.supply - pre.supply === rewardAtBlock, `${fmtEth(pqGot)} PQ (read before: ${fmtEth(reward)})`);
    const rentAtBlock = await rd(C, 'claimable', [tb.id], pre.bn);
    const stB = await settled(rB.receipt, burner, rentAtBlock, rB.fee);
    R.check('burn', 'outstanding rent settled in the burn', evB?.rent === rentAtBlock && stB.ok, `${fmtEth(rentAtBlock)} ETH (read before: ${fmtEth(rentB)}): ${rentAtBlock ? stB.how : 'nothing due'}`);
    const wasJoined = pre.totalMinted > createdBefore(epochOf(tb.id) + 1);
    R.check('burn', 'books: totalBurned + 1, liveEligible or burnedInEpoch', post.totalBurned === pre.totalBurned + 1n && (wasJoined ? post.liveEligible === pre.liveEligible - 1n : post.liveEligible === pre.liveEligible), wasJoined ? `liveEligible ${pre.liveEligible} -> ${post.liveEligible}` : 'epoch not joined: burnedInEpoch + 1');
    R.check('burn', 'the token is gone, its record stays', (await revertName(burner, C, 'claim', [tb.id])) === 'NoSuchToken' && (await rd(C, 'claimable', [tb.id])) === 0n && Number(await rd(C, 'levelOf', [tb.id])) > 0, `levelOf(${tb.id}) still readable`);
    mine.splice(mine.indexOf(tb), 1);

    // ---------------------------------------------------------------------------------------- 7. a mint after the burn
    const lastMint = await mintOne(MINTS - 1, minterOf(MINTS - 1)); // its split carries the dead token's 30 % to the hook
    if (lastMint) {
      R.eq('reveal', `reveal(${lastMint.id}) in the mint block's successor reverts`, await revertName(accounts[0], C, 'reveal', [lastMint.id]), 'RevealTooEarly');
      await waitBlock(lastMint.mintBlock + 2n, 'the block after the last mint must exist');
      const r1 = await send(`reveal(${lastMint.id})`, accounts[0], C, 'reveal', [lastMint.id]);
      const ev = events(r1.receipt, cAbi, 'Revealed')[0]?.args;
      const target = await pc.getBlock({ blockNumber: lastMint.mintBlock + 1n });
      R.check('reveal', `reveal(${lastMint.id}) by a non-owner`, r1.receipt.status === 'success' && ev?.tokenId === lastMint.id && ev.fallbackSeed === false && ev.seed === viem.keccak256(viem.concat([TAG_SEED, lastMint.commit, target.hash])), 'Revealed event, seed = H(TAG_SEED, commit, blockhash)');
      await checkUri('art', lastMint.id);
    }
    const sE = await snap();
    for (const t of mine.slice(0, 4)) {
      const e = epochOf(t.id);
      let want = 0n;
      if (sE.totalMinted > createdBefore(e + 1)) {
        const j = await rd(C, 'joinAcc', [BigInt(e)], sE.bn);
        want = (sE.accPerToken - (t.cursorAcc > j ? t.cursorAcc : j)) / K.ACC_SCALE;
      }
      R.eq('rent', `claimable(${t.id}) after the burn and one more mint`, await rd(C, 'claimable', [t.id], sE.bn), want);
    }
  }

  // -------------------------------------------------------------------------------------------- 8. solvency
  await solvency('solvency');
} catch (e) {
  if (e instanceof Halt) { console.error(`e2e_live: stopped: ${e.message}`); exitCode = 2; }
  else { console.error('e2e_live: error:', e.shortMessage ?? e.message); R.check('run', 'completed', false, (e.shortMessage ?? e.message).slice(0, 100)); }
} finally {
  await solver.close().catch(() => {});
}
R.print();
if (!DRY) for (const a of accounts) console.log(`account ${a.name} ${a.address}: ${fmtEth(await pc.getBalance({ address: a.address }))} ETH now`);
process.exit(exitCode === 2 ? 2 : R.failed ? 1 : exitCode); // 2: it could not run (budget, balance); 1: a check failed
