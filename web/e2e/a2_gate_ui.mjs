#!/usr/bin/env node
// A2, the part done through the site: a fresh low-difficulty deployment on a local anvil fork that
// contracts/integration/tools/e2e_gate.mjs has filled to one mint below the trading gate. Through the page: the
// last mint before the gate (it must be an ordinary mint), the hidden admin page and "Open pool" with the deployer
// account, the launch fee decay as the Token page shows it, and the credit line of an owner that is a contract
// refusing ETH.
//
//   node e2e/a2_gate_ui.mjs --base http://127.0.0.1:4174/ --fork http://127.0.0.1:8546 \
//        --alias https://pq-fork.localhost --manifest <scratch manifest> [--gate-json <E2E_OUT of e2e_gate>] [--out <dir>]
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createPublicClient, http, parseEventLogs, encodeFunctionData, isAddressEqual, formatEther } from 'viem';
import { launch, DEV, sleep, Checks, loadJson } from './harness.mjs';
import { abiOf, feeAt } from '../../contracts/integration/tools/e2e_common.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const base = arg('base', 'http://127.0.0.1:4174/');
const forkRpc = arg('fork', 'http://127.0.0.1:8546');
const alias = arg('alias', 'https://pq-fork.localhost');
const manifest = loadJson(resolve(arg('manifest')));
const outDir = arg('out') ? resolve(arg('out')) : null;
if (outDir) mkdirSync(outDir, { recursive: true });
const gateJson = arg('gate-json') && existsSync(resolve(arg('gate-json'))) ? loadJson(resolve(arg('gate-json'))) : null;
const endpoints = loadJson(new URL('../src/config/rpc-endpoints.json', import.meta.url)).chains[String(manifest.chainId)];

const C = { address: manifest.addresses.collection, abi: abiOf('TestnetCollection') };
const H = { address: manifest.addresses.hook, abi: abiOf('TestnetHook') };
const T = { address: manifest.addresses.token, abi: abiOf('Token') };
const pc = createPublicClient({ transport: http(forkRpc) });
const rd = (c, functionName, args = []) => pc.readContract({ ...c, functionName, args });
const deployer = manifest.addresses.deployer;
const minter = DEV[2];
const stranger = DEV[3];
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`.toLowerCase();
const R = new Checks();
const gasNotes = [];
const t0 = Date.now();
setTimeout(() => { console.error('a2: global timeout'); process.exit(3); }, 25 * 60_000).unref();

const h = await launch({ base, forkRpc, alias, chainId: manifest.chainId, publicRpcOrigins: endpoints.map((e) => new URL(e.url).origin) });
const { rpc } = h;
let ticking = true;
const ticker = setInterval(() => { if (ticking) rpc('anvil_mine', [1]).catch(() => {}); }, 4000);
let s;
try {
  await h.syncClock();
  s = await h.newSession({ account: stranger });
  const { page } = s;
  const receiptOf = async (hash) => { for (let i = 0; i < 60; i++) { const r = await pc.getTransactionReceipt({ hash }).catch(() => null); if (r) return r; await sleep(200); } return null; };
  const lastTx = () => s.wallet.sent.at(-1);
  async function noteGas(what, rec) {
    const r = await receiptOf(rec.hash);
    const limit = Number(BigInt(rec.gas));
    const m = /node estimate ([\d,]+)/.exec(rec.statusText ?? '');
    gasNotes.push({ what, estimate: m ? Number(m[1].replace(/,/g, '')) : Math.round(limit / 1.25), limit, used: Number(r.gasUsed), status: r.status, hash: rec.hash });
    return r;
  }
  const connectAs = async (a) => { await s.setAccount(a); return page.waitForFunction((x) => (document.querySelector('header')?.textContent || '').toLowerCase().includes(x), { timeout: 10_000 }, a.slice(0, 6).toLowerCase()).then(() => true, () => false); };
  const statusText = () => page.evaluate(() => [...document.querySelectorAll('[role=status], [role=alert]')].map((e) => e.textContent).join(' ').trim());

  const gate = await rd(H, 'TRADING_OPENS_AT');
  const start = await rd(C, 'totalMinted');
  console.log(`start: totalMinted ${start} of ${gate}, level ${await rd(C, 'requiredBits')} bits`);
  if (start !== gate - 1n) throw new Error(`this script expects totalMinted = gate - 1 (${gate - 1n}), found ${start}`);

  // ================================================================================ 1. before the gate
  await s.open('/token');
  R.check('before', 'connect', await s.connect(), short(stranger));
  let ok = await s.waitText(/Closed/i, 30_000);
  let text = await s.text();
  const reserve0 = await rd(H, 'launchReserve');
  R.check('before', 'Token page: pool closed, mint count against the gate, the reserve', ok && text.includes('1,015 of 1,016') && text.includes(formatEther(reserve0).slice(0, 8)), (/Reserve now[^\n]*\n?[^\n]*/i.exec(text)?.[0] ?? '').replace(/\s+/g, ' '));
  await s.go('/admin');
  R.check('admin', 'not the deployer: /admin is the not-found page', (await s.waitText(/Page not found/i, 10_000)) && !/Open pool/i.test(await s.text()), short(stranger));
  R.check('admin', 'no link to the admin page anywhere in the header or footer', !(await page.evaluate(() => [...document.querySelectorAll('a')].some((a) => /admin/i.test(a.getAttribute('href') ?? '') || /admin/i.test(a.textContent)))), '');
  await connectAs(deployer);
  ok = await s.waitText(/Pool and project/i, 15_000);
  await s.waitText(/to go\)/, 15_000);
  text = await s.text();
  R.check('admin', 'the deployer sees it; "Open pool" is disabled one mint before the gate', ok && /1 to go/.test(text) && (await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Open pool$/.test(b.textContent))?.disabled === true)), (/Possible once[^\n]*/.exec(text)?.[0] ?? ''));

  // ================================================================================ 2. the mint that reaches the gate
  await connectAs(minter);
  await s.go('/mine');
  await s.waitText(/Mine a \d+-bit lock/, 30_000);
  const need = Number(await rd(C, 'requiredBits'));
  await page.evaluate((b) => document.querySelector(`input[name=level][value="${b}"]`)?.click(), need);
  await sleep(300);
  const tMine = Date.now();
  await s.click('button', /^Mine a \d+-bit lock/);
  ok = await page.waitForFunction(() => [...document.querySelectorAll('article[aria-label^="Solved"]')].some((a) => [...a.querySelectorAll('button')].some((b) => /^Mint for/.test(b.textContent) && !b.disabled)), { timeout: 300_000 }).then(() => true, () => false);
  R.check('gate', `a ${need}-bit lock is solved in the page`, ok, `${((Date.now() - tMine) / 1000).toFixed(1)} s`);
  await page.evaluate(() => { for (const a of document.querySelectorAll('article[aria-label^="Solved"]')) { const b = [...a.querySelectorAll('button')].find((x) => /^Mint for/.test(x.textContent) && !x.disabled); if (b) { b.click(); return; } } });
  ok = await page.waitForFunction(() => [...document.querySelectorAll('article[aria-label^="Solved"] .tag')].some((t) => t.textContent === 'minted') || !!document.querySelector('article[aria-label^="Solved"] [role=alert]'), { timeout: 60_000 }).then(() => true, () => false);
  let rc = await noteGas(`mint #${gate} (the mint that reaches the gate)`, lastTx());
  const median = gateJson?.gas?.['6']?.median;
  const g = gasNotes.at(-1);
  R.check('gate', `mint #${gate} through the page succeeds`, ok && rc.status === 'success' && (await rd(C, 'totalMinted')) === gate && isAddressEqual(await rd(C, 'ownerOf', [gate]), minter), await statusText());
  R.check('gate', 'it is an ordinary mint: no pool event, pool still closed, the reserve only grew', parseEventLogs({ abi: H.abi, logs: rc.logs }).every((l) => l.eventName === 'Funded') && !(await rd(H, 'launched')) && (await rd(H, 'launchReserve')) > reserve0 && (await rd(T, 'launchMinted')) === false, `reserve ${formatEther(await rd(H, 'launchReserve'))} ETH`);
  R.check('gate', 'its gas is that of any other mint of the epoch', median ? Math.abs(g.used - median) < 60_000 : g.used < 400_000, `used ${g.used}, site estimate ${g.estimate}, limit ${g.limit}${median ? `; median of the epoch's scripted mints ${median}` : ''}`);

  // ================================================================================ 3. open the pool from the admin page
  await connectAs(stranger);
  await s.go('/admin');
  R.check('admin', 'after the gate: still the not-found page for other accounts', (await s.waitText(/Page not found/i, 10_000)) && !/Open pool/i.test(await s.text()), '');
  await connectAs(deployer);
  await s.waitText(/Pool and project/i, 15_000);
  ok = await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /^Open pool$/.test(b.textContent) && !b.disabled), { timeout: 40_000 }).then(() => true, () => false);
  text = await s.text();
  const [reserve, supply0, LAUNCH_PRICE] = await Promise.all([rd(H, 'launchReserve'), rd(T, 'totalSupply'), rd(H, 'LAUNCH_PRICE')]);
  const Tt = (reserve * 10n ** 18n) / LAUNCH_PRICE;
  R.check('open', 'the deployer gets "Open pool" once the gate is reached, with the projected position', ok && text.includes('1,016 / 1,016') && /Projected launch position/i.test(text), (/Projected launch position[^\n]*\n?[^\n]*\n?[^\n]*/i.exec(text)?.[0] ?? '').replace(/\s+/g, ' '));
  const hint = /Gas: [^\n]*/.exec(text)?.[0] ?? '';
  if (outDir) await s.shot(join(outDir, 'a2-admin-before-open.png'));
  ticking = false;
  await s.click('button', /^Open pool$/);
  ok = await s.waitText(/The pool is open\./, 60_000);
  rc = await noteGas('openPool() from the admin page', lastTx());
  ticking = true;
  const L = parseEventLogs({ abi: H.abi, logs: rc.logs, eventName: 'Launched' })[0]?.args;
  const [supply1, liq, used, queue, since] = await Promise.all([rd(T, 'totalSupply'), rd(H, 'launchLiquidity'), rd(H, 'launchEthUsed'), rd(H, 'queue'), rd(H, 'tradingSince')]);
  const og = gasNotes.at(-1);
  R.check('open', 'openPool() through the page', ok && rc.status === 'success' && !!L && (await rd(H, 'launched')), `estimate ${og.estimate}, limit ${og.limit}, used ${og.used}`);
  R.check('open', 'the gas limit the site proposed covers it (estimate + 25 %)', og.used <= og.limit && og.limit === Math.floor(og.estimate * 1.25), `page hint: "${hint}"`);
  R.check('open', 'launch PQ = reserve / LAUNCH_PRICE; the token supply grows by exactly that', !!L && L.tokenUsed <= Tt && Tt - L.tokenUsed < 10n ** 6n && supply1 - supply0 === L.tokenUsed && (await rd(T, 'launchSupply')) === Tt, `reserve ${formatEther(reserve)} ETH / ${formatEther(LAUNCH_PRICE)} = ${formatEther(Tt)} PQ; supply ${formatEther(supply0)} -> ${formatEther(supply1)} PQ`);
  R.check('open', 'the reserve became liquidity; only wei of dust start the queue', !!L && L.ethUsed === used && L.liquidity === liq && reserve - used === queue && queue < 10n ** 6n, `ETH in the pool ${formatEther(used)}, queue ${queue} wei, liquidity ${liq}`);
  await s.waitText(/Liquidity \(hook position\)/i, 30_000);
  text = await s.text();
  R.check('open', 'the admin page shows the open pool and disables the button', /The pool is open\./.test(text) && (await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Open pool$/.test(b.textContent))?.disabled === true)), '');
  if (outDir) await s.shot(join(outDir, 'a2-admin-open.png'));

  // ================================================================================ 4. launch fee decay on the Token page
  const feeOnPage = async () => {
    const t = await s.text();
    const m = /Trade fee\s*([\d.]+)\s*%([^\n]*)/i.exec(t);
    return m ? { pct: Number(m[1]), rest: m[2].trim() } : null;
  };
  const chainNow = async () => Number((await pc.getBlock()).timestamp);
  const window = (t, slack) => { const a = feeAt(t + slack, Number(since)) / 100; const b = feeAt(t - 3, Number(since)) / 100; return [a, b]; };
  await s.go('/token');
  await s.waitText(/Trade fee/i, 30_000);
  const samples = [];
  for (const step of [0, 20, 20, 25]) {
    if (step) { await h.warp(step, [page]); await sleep(1500); }
    const f = await feeOnPage();
    const t = await chainNow();
    const [lo, hi] = window(t, 16);
    samples.push({ t: t - Number(since), page: f?.pct, lo, hi, rest: f?.rest ?? '', chain: Number(await rd(H, 'currentFee')) / 100 });
  }
  R.check('fee', 'Token page: the trade fee falls from 50 % to 5 % over the first 60 s', samples.every((x) => x.page !== undefined && x.page >= x.lo - 0.01 && x.page <= x.hi + 0.01) && samples[0].page > samples[1].page && samples[1].page > samples[2].page && samples.at(-1).page === 5, samples.map((x) => `+${x.t}s page ${x.page} % (chain ${x.chain} %)`).join(', '));
  R.check('fee', 'the page says when the decay ends, and stops saying it afterwards', /launch decay ends in/.test(samples[0].rest) && !/decay ends/.test(samples.at(-1).rest), `"${samples[0].rest}" -> "${samples.at(-1).rest}"`);
  text = await s.text();
  R.check('fee', 'Token page after the opening: pool open, launch mint, depth', /Open/.test(text) && text.includes(Number(formatEther(Tt)).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 }).slice(0, 7)), (/Launch mint[^\n]*\n?[^\n]*/i.exec(text)?.[0] ?? '').replace(/\s+/g, ' '));
  if (outDir) await s.shot(join(outDir, 'a2-token-open.png'));

  // ================================================================================ 5. an owner that is a contract refusing ETH
  {
    const refuser = '0x00000000000000000000000000000000be7ec7e1';
    await rpc('anvil_setCode', [refuser, '0x60006000fd']); // every call, and every plain transfer, reverts
    await rpc('anvil_setBalance', [refuser, '0xde0b6b3a7640000']);
    const id = 240n; // moved to dev account 9 by the gate script
    const owner = await rd(C, 'ownerOf', [id]);
    await receiptOf(await rpc('eth_sendTransaction', [{ from: owner, to: C.address, data: encodeFunctionData({ abi: C.abi, functionName: 'transferFrom', args: [owner, refuser, id] }) }]));
    const due = await rd(C, 'claimable', [id]);
    await connectAs(refuser);
    await s.go(`/nft/${id}`);
    ok = await s.click('button', /^Claim 0\.\d/, { timeout: 45_000 });
    ok = ok && (await page.waitForFunction(() => /Rent (sent|credited)/.test(document.body.innerText) || !!document.querySelector('[role=alert]'), { timeout: 40_000 }).then(() => true, () => false));
    const said = await statusText();
    rc = await noteGas(`claim(${id}) by a contract that refuses ETH (credited)`, lastTx());
    const owed = await rd(C, 'owed', [refuser]);
    R.check('credit', 'claim through the page for a contract owner that refuses ETH: credited (RentDeferred)', ok && rc.status === 'success' && owed === due && due > 0n && parseEventLogs({ abi: C.abi, logs: rc.logs, eventName: 'RentDeferred' }).length === 1, `owed ${formatEther(owed)} ETH`);
    R.check('credit', 'the page says credited, not sent, and where to withdraw', /Rent credited, not sent\./.test(said) && /My NFTs/.test(said), said.slice(0, 170));
    await s.go('/collection/mine');
    ok = await s.waitText(/Credited ETH/i, 70_000);
    const line = await page.evaluate(() => [...document.querySelectorAll('.panel')].find((p) => /Credited ETH/i.test(p.textContent))?.innerText.replace(/\s+/g, ' ') ?? '');
    R.check('credit', 'My NFTs shows the credit line with the amount', ok && line.includes(formatEther(owed).slice(0, 10)), line.slice(0, 120));
    const sent0 = s.wallet.sent.length;
    await s.click('button', /^Withdraw credited ETH$/);
    await page.waitForFunction(() => /Withdrawn\./.test(document.body.innerText) || !!document.querySelector('[role=alert]'), { timeout: 30_000 }).catch(() => {});
    const res1 = await statusText();
    R.check('credit', 'withdrawOwed() to the refusing contract: stopped by the simulation with a clear message, nothing sent', /ETH transfer failed|cannot receive/i.test(res1) && s.wallet.sent.length === sent0 && (await rd(C, 'owed', [refuser])) === owed, res1.slice(0, 120));
    await page.type('input#credit-to', '0x1234');
    await sleep(300);
    R.check('credit', 'the address field rejects a malformed address', (await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Withdraw to this address$/.test(b.textContent))?.disabled === true)) && /full address/.test(await page.evaluate(() => document.querySelector('#credit-to-problem')?.textContent ?? '')), '');
    await page.evaluate(() => { const i = document.querySelector('input#credit-to'); i.focus(); i.select(); });
    await page.keyboard.press('Backspace');
    const to = DEV[8];
    const b0 = await pc.getBalance({ address: to });
    await page.type('input#credit-to', to);
    await s.click('button', /^Withdraw to this address$/);
    ok = await s.waitText(/Withdrawn\./, 40_000);
    rc = ok ? await noteGas('withdrawOwedTo(address) from the credit line', lastTx()) : null;
    R.check('credit', 'withdrawOwedTo(another address) through the credit line pays the credit there', ok && rc?.status === 'success' && (await rd(C, 'owed', [refuser])) === 0n && (await pc.getBalance({ address: to })) - b0 === owed && /withdrawOwedTo\(/.test(lastTx().previewText), `${formatEther(owed)} ETH to ${short(to)}; preview: ${lastTx().previewText.replace(/\s+/g, ' ').slice(0, 110)}`);
    R.check('credit', 'afterwards the line keeps the result and offers nothing more to withdraw', await page.waitForFunction(() => { const p = [...document.querySelectorAll('.panel')].find((x) => /Credited ETH/i.test(x.textContent)); return !!p && /nothing left to withdraw/i.test(p.textContent) && /Withdrawn\./.test(p.textContent) && !p.querySelector('button'); }, { timeout: 20_000 }).then(() => true, () => false), '');
  }

  // ================================================================================ 6. hygiene
  const noise = s.errors.filter((e) => !/Failed to load resource|net::ERR_FAILED|status of 4\d\d/.test(e));
  R.check('hygiene', 'no console error on any page', noise.length === 0, noise.slice(0, 3).join(' | '));
  R.check('hygiene', 'no CSP violation; no signature request', (await s.csp()).length === 0 && s.wallet.forbidden.length === 0, '');
} catch (e) {
  R.check('run', 'completed', false, (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e)).slice(0, 400));
  if (s && outDir) await s.shot(join(outDir, 'a2-failure.png')).catch(() => {});
  if (s) console.log('page text at failure:', (await s.text().catch(() => '')).slice(0, 1500));
} finally {
  clearInterval(ticker);
  await rpc('evm_setAutomine', [true]).catch(() => {});
  await h.close().catch(() => {});
}

console.log('\nGas: the estimate the site proposed, the limit it sent, the gas used');
for (const g of gasNotes) console.log(`  ${g.what.padEnd(64)} estimate ${String(g.estimate).padStart(8)}  limit ${String(g.limit).padStart(8)}  used ${String(g.used).padStart(8)}  ${g.status}`);
console.log(`\nA2 (site): ${R.summary()} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
if (outDir) writeFileSync(join(outDir, 'a2-ui-result.json'), JSON.stringify({ checks: R.rows, gas: gasNotes }, null, 1));
process.exit(R.failed ? 1 : 0);
