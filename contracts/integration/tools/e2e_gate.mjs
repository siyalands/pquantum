#!/usr/bin/env node
// Fills a LOCAL anvil deployment up to the trading gate with real mints: every lock is solved with the project's
// miner, every mint is checked against the SPEC 11.2 model, and the solvency invariants are checked on the way.
// Some tokens are claimed, transferred and burned in between so that the dead-share path is exercised too.
//
// It only talks to an anvil node on this machine (it needs anvil's unlocked dev accounts and time control) and
// refuses anything else. No key is read or used.
//
//   E2E_RPC_URL    http://127.0.0.1:<port> of the anvil node                 (default http://127.0.0.1:8545)
//   E2E_MANIFEST   path of the deployment manifest written by Deploy.s.sol   (required)
//   E2E_TARGET     stop when totalMinted reaches this number                  (default: TRADING_OPENS_AT - 1)
//   E2E_OUT        optional path of a JSON summary
//
//   E2E_MANIFEST=deployments/11155111.json node tools/e2e_gate.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { viem, abiOf, K, epochOf, createdBefore, priceOf, splitAtMint, burnRewardAt, makeSolver, mintArgs, fmtEth, Report, ANVIL_ADDRESSES, rpc as rawRpc } from './e2e_common.mjs';

const url = process.env.E2E_RPC_URL ?? 'http://127.0.0.1:8545';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url)) { console.error('e2e_gate: E2E_RPC_URL must be an anvil node on this machine'); process.exit(2); }
if (!process.env.E2E_MANIFEST) { console.error('e2e_gate: set E2E_MANIFEST'); process.exit(2); }
const manifest = JSON.parse(readFileSync(process.env.E2E_MANIFEST, 'utf8'));
const rpc = (m, p) => rawRpc(url, m, p);
try { await rpc('anvil_nodeInfo'); } catch { console.error('e2e_gate: the node is not anvil'); process.exit(2); }

const pc = viem.createPublicClient({ transport: viem.http(url) });
const testnet = manifest.testnetVariants !== false; // chain id 1 gets the ownerless contracts
const C = { address: manifest.addresses.collection, abi: abiOf(testnet ? 'TestnetCollection' : 'Collection') };
const H = { address: manifest.addresses.hook, abi: abiOf(testnet ? 'TestnetHook' : 'Hook') };
const T = { address: manifest.addresses.token, abi: abiOf('Token') };
const rd = (c, functionName, args = [], blockNumber) => pc.readContract({ ...c, functionName, args, ...(blockNumber !== undefined ? { blockNumber } : {}) });
const R = new Report();
const priceEpoch0 = BigInt(manifest.constants.priceEpoch0Wei);
const gate = await rd(H, 'TRADING_OPENS_AT');
const target = BigInt(process.env.E2E_TARGET ?? gate - 1n);
const minters = ANVIL_ADDRESSES.slice(1, 9);
const hex = (n) => '0x' + BigInt(n).toString(16);

let now = Number((await pc.getBlock()).timestamp);
const mintStart = Number(await rd(C, 'MINT_START'));
if (now < mintStart) now = mintStart;
/** Sends from an unlocked dev account in a block of its own at chain time now + dt. */
async function send(from, to, data, value = 0n, dt = 1, gas = 2_000_000) {
  now += dt;
  await rpc('evm_setNextBlockTimestamp', [now]);
  const hash = await rpc('eth_sendTransaction', [{ from, to, data, value: hex(value), gas: hex(gas) }]);
  for (;;) { const r = await pc.getTransactionReceipt({ hash }).catch(() => null); if (r) return r; }
}
const call = (c, functionName, args) => viem.encodeFunctionData({ abi: c.abi, functionName, args });
const events = (c, rc, eventName) => viem.parseEventLogs({ abi: c.abi, logs: rc.logs, eventName }).map((l) => l.args);

async function invariants(step) {
  const bn = await pc.getBlockNumber();
  const total = Number(await rd(C, 'totalMinted', [], bn));
  let rent = 0n;
  for (let i = 1; i <= total; i += 250) {
    const ids = Array.from({ length: Math.min(250, total - i + 1) }, (_, j) => BigInt(i + j));
    for (const v of await Promise.all(ids.map((id) => rd(C, 'claimable', [id], bn)))) rent += v;
  }
  const [cBal, hBal, hookDue, totalOwed, reserve, queue, projectDue, totals, used] = await Promise.all([
    pc.getBalance({ address: C.address, blockNumber: bn }), pc.getBalance({ address: H.address, blockNumber: bn }), rd(C, 'hookDue', [], bn), rd(C, 'totalOwed', [], bn),
    rd(H, 'launchReserve', [], bn), rd(H, 'queue', [], bn), rd(H, 'projectDue', [], bn), rd(H, 'totals', [], bn), rd(H, 'launchEthUsed', [], bn)]);
  const need = rent + hookDue + totalOwed;
  const ok1 = cBal >= need;
  const ok2 = hBal >= reserve + queue + projectDue;
  const ok3 = totals[0] === reserve + queue + projectDue + totals[2] + totals[4] + used;
  R.check(step, `at ${total}: collection ETH >= rent owed + credited + hookDue`, ok1, `balance ${fmtEth(cBal)}, owed ${fmtEth(need)}, dust ${cBal - need} wei`);
  R.check(step, `at ${total}: hook ETH >= reserve + queue + project share`, ok2 && ok3, `balance ${fmtEth(hBal)}, reserve ${fmtEth(reserve)}, project ${fmtEth(projectDue)}, funded ${fmtEth(totals[0])}`);
  return { total, cBal, hBal, rent, reserve, projectDue, funded: totals[0], dust: cBal - need };
}

// what happens besides minting: [after this many mints]: burns (ids) / transfer / claim
const burnsAt = { 20: [18n, 3n], 60: [57n, 12n], 130: [125n, 30n], 300: [290n, 100n, 7n], 600: [580n, 200n], 900: [880n, 400n, 50n] };
const gas = {}; // epoch -> { first, rest: [] }
const bad = { model: 0, gasMax: 0 };
let fundedModel = 0n;
const solver = await makeSolver();
const serials = new Map();
const t0 = Date.now();
let solveMs = 0;
let exit = 0;
try {
  let total = await rd(C, 'totalMinted');
  if (total !== 0n) console.log(`note: starting from totalMinted ${total}; the funded-total check is skipped`);
  const fresh = total === 0n;
  console.log(`collection ${C.address}, gate ${gate}, target ${target}, START_BITS ${manifest.constants.startBits}`);
  await invariants('start');
  let acc = await rd(C, 'accPerToken');
  let live = await rd(C, 'liveEligible');
  while (total < target) {
    const id = total + 1n;
    const e = epochOf(id);
    // every tenth mint comes early (the level is still above the floor), the one after it late, so the level
    // returns to the floor instead of creeping up
    const dt = id % 10n === 0n ? 20 : id % 10n === 1n ? 100 : 60;
    const units = await rd(C, 'levelAt', [BigInt(now + dt)]);
    const bits = Number((units + 239n) / 240n);
    const miner = minters[Number(id % BigInt(minters.length))];
    let serial = serials.get(miner) ?? 0n;
    serials.set(miner, serial + 1n);
    const sol = await solver.solve({ chainId: manifest.chainId, collection: C.address, miner, level: bits, serial });
    solveMs += sol.solveMs;
    const burnedPrev = e > 0 && id === createdBefore(e) + 1n ? await rd(C, 'burnedInEpoch', [BigInt(e - 1)]) : 0n;
    const m = splitAtMint({ id, priceEpoch0, accPerToken: acc, liveEligible: live, burnedInPrevEpoch: burnedPrev });
    const rc = await send(miner, C.address, call(C, 'mint', mintArgs(sol)), m.price, dt);
    if (rc.status !== 'success') { R.check('mint', `mint #${id} at ${bits} bits`, false, `reverted (level ${units} units)`); throw new Error('mint reverted'); }
    const mined = events(C, rc, 'Mined')[0];
    const funded = events(H, rc, 'Funded')[0];
    [acc, live] = await Promise.all([rd(C, 'accPerToken'), rd(C, 'liveEligible')]);
    const okModel = mined?.tokenId === id && mined.price === m.price && acc === m.acc && live === m.live && funded?.amount === m.toHook && events(H, rc, 'Launched').length === 0;
    if (!okModel) { bad.model++; R.check('mint', `mint #${id} matches SPEC 11.2`, false, `acc ${acc} vs ${m.acc}, live ${live} vs ${m.live}, to hook ${funded?.amount} vs ${m.toHook}`); }
    fundedModel += m.toHook;
    const g = (gas[e] ??= { first: null, rest: [], bits: new Set() });
    g.bits.add(bits);
    if (m.joined || id === 1n) g.first = Number(rc.gasUsed); else g.rest.push(Number(rc.gasUsed));
    total = id;

    const n = Number(total);
    if (burnsAt[n]) {
      for (const b of burnsAt[n]) {
        const owner = await rd(C, 'ownerOf', [b]);
        const [reward, rent, pq0] = await Promise.all([rd(C, 'burnReward', [b]), rd(C, 'claimable', [b]), rd(T, 'balanceOf', [owner])]);
        const eb = epochOf(b);
        const rb = await send(owner, C.address, call(C, 'burn', [b]), 0n, 700); // BURN_DELAY is 600 s
        const ev = events(C, rb, 'Burned')[0];
        const pq1 = await rd(T, 'balanceOf', [owner]);
        R.check('burn', `burn #${b} (epoch ${eb}) at ${n} minted (epoch ${epochOf(total)})`, rb.status === 'success' && reward === burnRewardAt(b, total) && ev?.reward === reward && pq1 - pq0 === reward && ev.rent === rent, `${fmtEth(reward)} PQ, rent settled ${fmtEth(rent)} ETH, gas ${rb.gasUsed}`);
        (gas.burn ??= []).push(Number(rb.gasUsed));
        live = await rd(C, 'liveEligible');
      }
    }
    if (n % 40 === 0) { // one account claims up to 30 of its tokens
      const who = minters[(n / 40) % minters.length];
      const ids = [];
      for (let i = n; i >= 1 && ids.length < 30; i--) { if (Number(BigInt(i) % BigInt(minters.length)) === minters.indexOf(who)) { const o = await rd(C, 'ownerOf', [BigInt(i)]).catch(() => null); if (o && viem.isAddressEqual(o, who) && (await rd(C, 'claimable', [BigInt(i)])) > 0n) ids.push(BigInt(i)); } }
      if (ids.length) {
        const due = (await Promise.all(ids.map((i) => rd(C, 'claimable', [i])))).reduce((a, b) => a + b, 0n);
        const b0 = await pc.getBalance({ address: who });
        const rcl = await send(who, C.address, call(C, 'claimMany', [ids]), 0n, 1, 5_000_000);
        const got = (await pc.getBalance({ address: who })) - b0 + rcl.gasUsed * rcl.effectiveGasPrice;
        if (rcl.status !== 'success' || got !== due) R.check('claim', `claimMany of ${ids.length} tokens at ${n}`, false, `paid ${got}, due ${due}`);
        (gas.claimMany ??= []).push([ids.length, Number(rcl.gasUsed)]);
      }
    }
    if (n === 250) {
      const owner = await rd(C, 'ownerOf', [240n]);
      const due = await rd(C, 'claimable', [240n]);
      const rt = await send(owner, C.address, call(C, 'transferFrom', [owner, ANVIL_ADDRESSES[9], 240n]));
      R.check('transfer', 'transfer #240: claimable follows the token', rt.status === 'success' && (await rd(C, 'claimable', [240n])) === due && viem.isAddressEqual(await rd(C, 'ownerOf', [240n]), ANVIL_ADDRESSES[9]), `${fmtEth(due)} ETH, gas ${rt.gasUsed}`);
    }
    const boundary = id === createdBefore(e) + (8n << BigInt(e));
    if (boundary || n % 100 === 0 || total === target) {
      const s = await invariants('invariant');
      console.log(`${String(n).padStart(5)} minted | epoch ${e} at ${[...g.bits].join('/')} bits | price ${fmtEth(m.price)} | collection ${fmtEth(s.cBal)} ETH (rent owed ${fmtEth(s.rent)}) | reserve ${fmtEth(s.reserve)} | ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    }
  }
  R.check('mint', `${target} mints, every one checked against the SPEC 11.2 model (price, accPerToken, liveEligible, hook share)`, bad.model === 0, `${bad.model} mismatches`);
  if (fresh) R.eq('mint', 'hook totals().funded equals the sum of the model hook shares', (await rd(H, 'totals'))[0], fundedModel);
  const [launched, open, supply] = await Promise.all([rd(H, 'launched'), rd(H, 'tradingOpen'), rd(T, 'totalSupply')]);
  R.check('gate', `at ${target} minted: no pool, trading closed`, !launched && !open, `PQ supply ${fmtEth(supply)} (burn rewards only)`);
} catch (e) {
  R.check('run', 'completed', false, String(e?.message ?? e).slice(0, 300));
  exit = 1;
} finally { await solver.close().catch(() => {}); }

const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
console.log('\nmint gas by epoch (first mint of the epoch joins the previous one):');
for (const [e, g] of Object.entries(gas)) if (g.rest) console.log(`  epoch ${e}: ${[...g.bits].join('/')} bits, first ${g.first ?? '-'}, others min ${Math.min(...g.rest)} median ${med(g.rest)} max ${Math.max(...g.rest)} (${g.rest.length})`);
if (gas.burn) console.log(`  burn: min ${Math.min(...gas.burn)} max ${Math.max(...gas.burn)}`);
if (gas.claimMany) console.log(`  claimMany: ${gas.claimMany.map(([n, g]) => `${n}:${g}`).join(' ')}`);
console.log(`solving took ${(solveMs / 1000).toFixed(0)} s of ${((Date.now() - t0) / 1000).toFixed(0)} s`);
R.print();
if (process.env.E2E_OUT) writeFileSync(process.env.E2E_OUT, JSON.stringify({ rows: R.rows, gas: Object.fromEntries(Object.entries(gas).map(([k, v]) => [k, v.rest ? { bits: [...v.bits], first: v.first, min: Math.min(...v.rest), median: med(v.rest), max: Math.max(...v.rest) } : v])) }, null, 1));
process.exit(exit || (R.failed ? 1 : 0));
