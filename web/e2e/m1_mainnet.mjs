#!/usr/bin/env node
// M1: the launch on a local anvil fork of Ethereum MAINNET (chain id 1), with the ownerless contracts deployed by
// the real Deploy.s.sol at the real START_BITS / LAUNCH_BITS (54 / 86) and MINT_START still in the future. The built
// site (app mode, mainnet manifest only) in headless Chrome, the in-page miner and the test wallet:
//
//   the mainnet look (no testnet strip, wording, explorer links, meta tags); the countdown to MINT_START on chain
//   time, with a visitor clock that is hours off; mining before the opening; the mint button locked before the
//   opening (and a mint simulation reverting NotStarted); the page changing to "open" by itself; the launch level
//   falling from 86 bits; mint, reveal; a second and a third account into epoch 1; claim; burn; wrong network;
//   rejected signature; the admin page; gas estimate against gas used; console and CSP hygiene.
//
//   node e2e/m1_mainnet.mjs --base http://127.0.0.1:4181/ --fork http://127.0.0.1:8711 \
//        --alias https://pq-fork.localhost --manifest <scratch>/deployments/1.json [--out <dir>]
//
// Prerequisites: an anvil fork of mainnet with the code of the dev accounts cleared and the deployment made less
// than (MINT_START - 3 minutes) ago, the site built by e2e/mirror.mjs and served by scripts/serve-dist.mjs.
// Only anvil's published dev keys are used and nothing leaves this machine.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createPublicClient, http, parseEventLogs, encodeFunctionData, isAddressEqual, formatEther, toFunctionSelector } from 'viem';
import { launch, DEV, sleep, Checks, loadJson } from './harness.mjs';
import { abiOf, makeSolver, mintArgs, K } from '../../contracts/integration/tools/e2e_common.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const base = arg('base', 'http://127.0.0.1:4181/');
const forkRpc = arg('fork', 'http://127.0.0.1:8711');
const alias = arg('alias', 'https://pq-fork.localhost');
const manifest = loadJson(resolve(arg('manifest')));
const outDir = arg('out') ? resolve(arg('out')) : null;
if (outDir) mkdirSync(outDir, { recursive: true });
if (manifest.chainId !== 1 || manifest.testnetVariants !== false) { console.error('m1: this scenario is for a chain id 1 manifest with the ownerless contracts'); process.exit(2); }
const endpoints = loadJson(new URL('../src/config/rpc-endpoints.json', import.meta.url)).chains['1'];

const C = { address: manifest.addresses.collection, abi: abiOf('Collection') };
const T = { address: manifest.addresses.token, abi: abiOf('Token') };
const pc = createPublicClient({ transport: http(forkRpc) });
const rd = (c, functionName, args = []) => pc.readContract({ ...c, functionName, args });
const DEPLOYER = manifest.addresses.deployer;
const [A, B, Cc] = [DEV[2], DEV[3], DEV[4]];
const COMPETITOR = DEV[5];
const START = manifest.constants.startBits, LAUNCH = manifest.constants.launchBits, MINT_START = manifest.constants.mintStart;
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`.toLowerCase();
const R = new Checks();
const t0 = Date.now();
const timings = {};
setTimeout(() => { console.error('m1: global timeout'); process.exit(3); }, 45 * 60_000).unref();

const h = await launch({ base, forkRpc, alias, chainId: 1, publicRpcOrigins: endpoints.map((e) => new URL(e.url).origin) });
const { rpc } = h;
const solver = await makeSolver({ threads: 4 });
let ticking = true;
const ticker = setInterval(() => { if (ticking) rpc('anvil_mine', [1]).catch(() => {}); }, 4000);
const mineBlocks = (n) => rpc('anvil_mine', [n]);
const total = () => rd(C, 'totalMinted');
const chainNow = async () => Number((await pc.getBlock()).timestamp);
const gasNotes = [];
const clockSeconds = (txt) => { const p = txt.trim().split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };

let s;
try {
  await h.syncClock();
  let now = await chainNow();
  if (MINT_START - now < 180) throw new Error(`MINT_START is ${MINT_START - now} s away; this scenario needs a deployment whose MINT_START is at least 3 minutes ahead`);
  console.log(`start: chain time ${now}, MINT_START in ${MINT_START - now} s, level ${await rd(C, 'requiredBits')} bits, totalMinted ${await total()}`);

  // ================================================================================ 1. a visitor whose clock is wrong
  // Three hours ahead: by that clock minting would have been open for a long time.
  {
    const v = await h.newSession({ account: DEV[9] });
    await v.open('/');
    await v.page.evaluate((ms) => window.__setClockOffset(ms), (await chainNow()) * 1000 - Date.now() + 3 * 3600_000);
    await v.page.reload({ waitUntil: 'load' });
    const ok = await v.page.waitForSelector('[data-testid=mint-countdown]', { timeout: 30_000 }).then(() => true, () => false);
    await sleep(1500);
    const shown = ok ? clockSeconds(await v.page.$eval('[data-testid=mint-countdown]', (e) => e.textContent)) : -1;
    const real = MINT_START - (await chainNow());
    R.check('countdown', 'a visitor clock 3 h ahead: the countdown still follows the chain (MINT_START - block time)', ok && Math.abs(shown - real) <= 20, `page ${shown} s, chain ${real} s`);
    await v.go('/mine');
    await v.page.waitForSelector('[data-testid=mint-countdown]', { timeout: 20_000 }).catch(() => {});
    R.check('countdown', 'the same on the Mine page', /Minting opens in/i.test(await v.text()), '');
    await v.page.evaluate((ms) => window.__setClockOffset(ms), (await chainNow()) * 1000 - Date.now() - 3 * 3600_000);
    await v.page.reload({ waitUntil: 'load' });
    await v.page.waitForSelector('[data-testid=mint-countdown]', { timeout: 30_000 }).catch(() => {});
    await sleep(1500);
    const shown2 = clockSeconds(await v.page.$eval('[data-testid=mint-countdown]', (e) => e.textContent).catch(() => '0:00'));
    const real2 = MINT_START - (await chainNow());
    R.check('countdown', 'a visitor clock 3 h behind: the same', Math.abs(shown2 - real2) <= 20, `page ${shown2} s, chain ${real2} s`);
    await v.ctx.close();
  }

  // ================================================================================ 2. the mainnet look
  s = await h.newSession({ account: A });
  const { page } = s;
  await s.open('/');
  await page.waitForSelector('[data-testid=mint-countdown]', { timeout: 30_000 }).catch(() => {});
  const home = await s.text();
  const head = await page.evaluate(() => ({
    title: document.title, strip: !!document.querySelector('.net-strip'), badge: document.querySelector('.net-badge')?.textContent ?? '', select: !!document.querySelector('footer select'),
    og: document.querySelector('meta[property="og:image"]')?.content ?? '', desc: document.querySelector('meta[name=description]')?.content ?? '',
    links: [...document.querySelectorAll('footer a[href*="etherscan"]')].map((a) => a.href), git: [...document.querySelectorAll('a')].filter((a) => /github|gitlab/i.test(a.href)).length,
  }));
  R.check('mainnet', 'no TESTNET strip, badge says Ethereum, no network selector', !head.strip && head.badge === 'Ethereum' && !head.select, `badge "${head.badge}"`);
  R.check('mainnet', 'no "Sepolia", "testnet", "unaudited" or sweep wording on the home page', !/sepolia|testnet|unaudited|sweep/i.test(home), '');
  R.check('mainnet', 'footer says what is true: no owner, two internal reviews, no external audit', /no owner and no admin keys; they have had two internal security reviews and no audit by an external firm/.test(home), '');
  R.check('mainnet', 'contract links go to etherscan.io, with the manifest addresses', head.links.length >= 3 && head.links.every((l) => l.startsWith('https://etherscan.io/address/')) && head.links.some((l) => l.toLowerCase().includes(C.address.toLowerCase())), head.links[0]);
  R.check('mainnet', 'app-mode meta: title, description, card without SOON', /mine in your browser|Break a small elliptic-curve lock/.test(head.desc) && !/soon/i.test(head.desc + head.title) && head.og === 'https://pquantum.xyz/og-app.png', head.og);
  R.check('mainnet', 'no repository link', head.git === 0, '');
  R.check('mainnet', 'home reads the fork: "Live from Ethereum", level 86 bits', /Live from Ethereum/.test(home) && new RegExp(`${LAUNCH} bits`).test(home), '');
  for (const [path, re] of [['/docs', /Ethereum \(chain id 1\)/], ['/token', /PQ and the pool/], ['/collection', /Collection/]]) {
    await s.go(path);
    await s.waitText(re, 20_000);
    await sleep(600);
    const t = await s.text();
    R.check('mainnet', `${path}: no testnet wording`, re.test(t) && !/sepolia|testnet|unaudited|sweep/i.test(t), (/[^.]*(sepolia|testnet|unaudited|sweep)[^.]*/i.exec(t)?.[0] ?? '').slice(0, 120));
  }
  await s.go('/docs');
  await s.waitText(/For builders/, 20_000);
  const docs = await s.text();
  R.check('mainnet', 'docs: ownerless wording, mainnet addresses, Collection/Hook ABIs (not the Testnet ones)', /These contracts have no owner, admin, pause, proxy or setter/.test(docs) && /Ethereum mainnet addresses \(chain id 1\)/.test(docs) && docs.includes(C.address) && /abi\/Collection\.json/.test(docs) && !/TestnetCollection|TestnetHook/.test(docs), '');
  if (outDir) await s.shot(join(outDir, 'm1-home-before.png'));

  // ================================================================================ 3. connect, wrong network
  await s.go('/mine');
  R.check('wallet', 'connect through the EIP-6963 announcement', await s.connect(), short(A));
  await s.setChain(8453);
  let ok = await page.waitForFunction(() => /Switch to Ethereum mainnet/.test(document.querySelector('.banner.floating')?.textContent ?? ''), { timeout: 8000 }).then(() => true, () => false);
  const banner = await page.evaluate(() => document.querySelector('.banner.floating')?.innerText ?? '');
  R.check('wallet', 'wrong network: the banner asks for Ethereum mainnet', ok && /Base/.test(banner) && /Ethereum mainnet \(chain id 1\)/.test(banner.replace(/\s+/g, ' ')), banner.replace(/\s+/g, ' ').slice(0, 150));
  await page.evaluate(() => window.__wallet.refuseSwitch(true));
  await s.click('.banner.floating button', /Switch/);
  ok = await page.waitForFunction(() => /rejected/i.test(document.querySelector('.banner.floating [role=alert]')?.textContent ?? ''), { timeout: 8000 }).then(() => true, () => false);
  R.check('wallet', 'wrong network: a refused switch is explained', ok, '');
  await page.evaluate(() => window.__wallet.refuseSwitch(false));
  // the wallet stays on the wrong network until the first mint

  // ================================================================================ helpers on the page
  const solutions = () => page.evaluate(() => [...document.querySelectorAll('article[aria-label^="Solved"]')].map((a) => {
    const b = [...a.querySelectorAll('button')].find((x) => /^Mint|^Minting opens/.test(x.textContent));
    return { label: a.getAttribute('aria-label'), text: a.innerText.toLowerCase(), tag: a.querySelector('.tag')?.textContent ?? '', button: b?.textContent ?? '', disabled: b ? b.disabled : null, canMint: !!b && /^Mint for/.test(b.textContent) && !b.disabled };
  }));
  const jobs = () => page.evaluate(() => [...document.querySelectorAll('article[aria-label^="Job"]')].map((a) => ({ label: a.getAttribute('aria-label'), text: a.innerText, tag: a.querySelector('.tag')?.textContent ?? '' })));
  const levelRows = () => page.evaluate(() => [...document.querySelectorAll('input[name=level]')].map((i) => { const tr = i.closest('tr'); const td = [...tr.querySelectorAll('td')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()); return { bits: Number(i.value), checked: i.checked, expected: td[2], p90: td[3], accepted: td[4] }; }));
  async function startJob(level) {
    await s.go('/mine');
    await s.waitText(/Mine a \d+-bit lock/, 30_000);
    const picked = await page.evaluate((b) => { const r = document.querySelector(`input[name=level][value="${b}"]`); r?.click(); return !!r; }, level);
    if (!picked) return false;
    await sleep(200);
    return s.click('button', new RegExp(`^Mine a ${level}-bit lock`));
  }
  async function mineLock(level, ms = 600_000) {
    const before = (await solutions()).length;
    if (!(await startJob(level))) return { ok: false, why: `level ${level} is not offered` };
    const t = Date.now();
    for (;;) {
      const sols = await solutions();
      if (sols.length > before) return { ok: true, ms: Date.now() - t, sols };
      if (Date.now() - t > ms) return { ok: false, ms, sols, why: 'timeout' };
      await sleep(250);
    }
  }
  async function pressMint(account, { timeout = 60_000, match } = {}) {
    const bound = short(account);
    const t = Date.now();
    for (;;) {
      const clicked = await page.evaluate((bnd, m) => {
        for (const a of document.querySelectorAll('article[aria-label^="Solved"]')) {
          if (!a.innerText.toLowerCase().includes(bnd)) continue;
          if (m && !a.getAttribute('aria-label').includes(m)) continue;
          const b = [...a.querySelectorAll('button')].find((x) => /^Mint for/.test(x.textContent) && !x.disabled);
          if (b) { a.setAttribute('data-e2e', 'minting'); b.scrollIntoView({ block: 'center' }); b.click(); return a.getAttribute('aria-label'); }
        }
        return null;
      }, bound, match ?? null);
      if (clicked) break;
      if (Date.now() - t > 25_000) return { ok: false, text: 'no enabled Mint button for ' + bound };
      await sleep(300);
    }
    const t1 = Date.now();
    for (;;) {
      const st = await page.evaluate(() => {
        const a = document.querySelector('article[data-e2e="minting"]');
        if (!a) return { gone: true };
        return { alert: a.querySelector('[role=alert]')?.textContent ?? '', status: a.querySelector('[role=status]')?.textContent ?? '', tag: a.querySelector('.tag')?.textContent ?? '' };
      });
      if (st.alert || /Minted\./.test(st.status ?? '') || st.tag === 'minted') {
        await page.evaluate(() => document.querySelector('article[data-e2e="minting"]')?.removeAttribute('data-e2e'));
        return { ok: !st.alert, text: st.alert || st.status || st.tag };
      }
      if (Date.now() - t1 > timeout) return { ok: false, text: 'timeout: ' + JSON.stringify(st) };
      await sleep(250);
    }
  }
  const lastTx = () => s.wallet.sent.at(-1);
  async function receiptOf(hash) { for (let i = 0; i < 50; i++) { const r = await pc.getTransactionReceipt({ hash }).catch(() => null); if (r) return r; await sleep(200); } return null; }
  async function noteGas(what, rec) {
    if (!rec?.hash) return null;
    const r = await receiptOf(rec.hash);
    const limit = Number(BigInt(rec.gas));
    const m = /node estimate ([\d,]+)/.exec(rec.statusText ?? '');
    gasNotes.push({ what, estimate: m ? Number(m[1].replace(/,/g, '')) : Math.round(limit / 1.25), limit, used: Number(r.gasUsed), status: r.status, hash: rec.hash });
    return r;
  }
  async function connectAs(account) { await s.setAccount(account); return page.waitForFunction((x) => (document.querySelector('header')?.textContent || '').toLowerCase().includes(x), { timeout: 10_000 }, account.slice(0, 6).toLowerCase()).then(() => true, () => false); }
  /** A mint by another miner, solved in Node with the same library and sent straight to the fork. */
  async function competitorMint(extraBits = 0) {
    const [lvl, price] = await Promise.all([rd(C, 'requiredBits'), rd(C, 'mintPrice')]);
    let serial = 0n;
    while (await rd(C, 'serialUsed', [COMPETITOR, serial])) serial++;
    const sol = await solver.solve({ chainId: 1, collection: C.address, miner: COMPETITOR, level: Number(lvl) + extraBits, serial });
    const hash = await rpc('eth_sendTransaction', [{ from: COMPETITOR, to: C.address, data: encodeFunctionData({ abi: C.abi, functionName: 'mint', args: mintArgs(sol) }), value: '0x' + price.toString(16), gas: '0x' + (900_000).toString(16) }]);
    await mineBlocks(1);
    return receiptOf(hash);
  }
  /** Moves chain time (and the page clock) until a lock of `bits` is accepted. */
  async function warpUntilAccepted(bits) {
    for (let i = 0; i < 6; i++) {
      const units = Number(await rd(C, 'currentLevel'));
      if (units <= 240 * bits) return true;
      await h.warp(units - 240 * bits + 2, [page]);
    }
    return Number(await rd(C, 'currentLevel')) <= 240 * bits;
  }

  // ================================================================================ 4. before MINT_START: mine, but no mint
  await s.go('/mine');
  await s.waitText(/Required level[\s\S]*\d+ bits/i, 30_000);
  await page.waitForSelector('input[name=level]', { timeout: 30_000 });
  let rows = await levelRows();
  R.check('before', `Mine page: required level is LAUNCH_BITS (${LAUNCH}), countdown shown`, new RegExp(`Required level\\s*${LAUNCH} bits`, 'i').test(await s.text()) && /Minting opens in/i.test(await s.text()), '');
  R.check('before', `levels offered go down to the floor (${START}) with the time each becomes acceptable`, rows.some((r) => r.bits === START && /^in \d/.test(r.accepted)) && rows.some((r) => r.bits === LAUNCH), rows.map((r) => `${r.bits}:${r.accepted}`).join(' '));
  R.check('before', 'the suggestion is not the 86-bit launch level', (rows.find((r) => r.checked)?.bits ?? LAUNCH) < LAUNCH, `suggested ${rows.find((r) => r.checked)?.bits} bits`);
  // speed of this machine as the page measures it, and what it means for the launch level
  await s.click('button', /^Measure this device$/);
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /^Measure again$/.test(b.textContent)), { timeout: 90_000 }).catch(() => {});
  await sleep(500);
  rows = await levelRows();
  timings.benchmark = await page.evaluate(() => document.querySelector('#dev-h')?.closest('section')?.innerText.replace(/\s+/g, ' ').slice(0, 400) ?? '');
  timings.estimates = Object.fromEntries(rows.map((r) => [r.bits, { expected: r.expected, p90: r.p90, accepted: r.accepted }]));
  R.check('before', 'after the speed measurement the suggestion is a lock that is ready when the level reaches it', (rows.find((r) => r.checked)?.bits ?? 0) >= START, `suggested ${rows.find((r) => r.checked)?.bits} bits; estimates ${rows.map((r) => `${r.bits}b ${r.expected}`).join(', ')}`);

  const m54 = await mineLock(START);
  timings.first54 = m54.ms;
  R.check('before', `a real ${START}-bit lock is solved in the page before the opening`, m54.ok, m54.ok ? `${(m54.ms / 1000).toFixed(1)} s` : JSON.stringify(m54.why));
  let sols = await solutions();
  const sentBefore = s.wallet.sent.length;
  R.check('before', 'the solved lock waits for the opening: no mint button, a countdown in its place', sols[0]?.tag === 'waiting for the opening' && sols[0]?.disabled === true && /^Minting opens in \d/.test(sols[0]?.button ?? ''), `tag "${sols[0]?.tag}", button "${sols[0]?.button}"`);
  await page.evaluate(() => { for (const b of document.querySelectorAll('article[aria-label^="Solved"] button')) if (/^Minting opens/.test(b.textContent)) b.click(); });
  await sleep(800);
  R.check('before', 'pressing it sends nothing', s.wallet.sent.length === sentBefore, `${s.wallet.sent.length - sentBefore} wallet requests`);
  // what the contract would have said (runbook section 7 step 5): the lock is right and the only objection is the time
  await s.click('article[aria-label^="Solved"] button', /^Show details$/);
  await sleep(300);
  const calldata = await page.evaluate(() => { const dts = [...document.querySelectorAll('article[aria-label^="Solved"] dt')]; return dts.find((d) => d.textContent === 'Calldata')?.nextElementSibling?.textContent ?? ''; });
  let revert = '';
  try { await pc.call({ account: A, to: C.address, data: calldata, value: BigInt(manifest.constants.priceEpoch0Wei) }); revert = 'no revert'; } catch (e) { revert = (e.walk?.((x) => x.data)?.data ?? e.data ?? e.shortMessage ?? String(e)).toString(); }
  const notStarted = toFunctionSelector('NotStarted()');
  R.check('before', 'the lock mined in the page, sent as a mint simulation now, reverts NotStarted and for no other reason', revert.startsWith(notStarted), `eth_call -> ${revert.slice(0, 20)} (NotStarted = ${notStarted})`);

  // a larger lock, also before the opening: what a visitor who wants to be early would mine
  const BIG = rows.map((r) => r.bits).filter((b) => b > START && b <= 62).at(-1) ?? START + 4;
  const mBig = await mineLock(BIG, 900_000);
  timings.big = { bits: BIG, ms: mBig.ms };
  R.check('before', `a ${BIG}-bit lock is solved in the page before the opening`, mBig.ok, mBig.ok ? `${(mBig.ms / 1000).toFixed(1)} s` : JSON.stringify(mBig.why));
  if (outDir) await s.shot(join(outDir, 'm1-mine-before.png'));

  // ================================================================================ 5. the opening, without a reload
  now = await chainNow();
  if (MINT_START - now > 40) await h.warp(MINT_START - now - 30, [page]);
  await page.evaluate(() => { window.__e2eNoReload = true; });
  await s.go('/mine');
  ok = await page.waitForFunction(() => { const e = document.querySelector('[data-testid=mint-countdown]'); if (!e) return false; const p = e.textContent.trim().split(':').map(Number); return p.length === 2 && p[0] === 0; }, { timeout: 20_000, polling: 200 }).then(() => true, () => false);
  const left = ok ? clockSeconds(await page.$eval('[data-testid=mint-countdown]', (e) => e.textContent).catch(() => '9:59')) : -1;
  R.check('opening', 'half a minute before MINT_START the countdown is still there', ok && left > 0 && left <= 45, `${left} s left`);
  const tFlip = Date.now();
  ok = await page.waitForFunction(() => !document.querySelector('[data-testid=mint-countdown]') && /Minting opened/.test(document.body.innerText), { timeout: 90_000, polling: 250 }).then(() => true, () => false);
  const afterFlip = await chainNow();
  R.check('opening', 'the page changes to "open" by itself when the chain reaches MINT_START (no reload)', ok && (await page.evaluate(() => window.__e2eNoReload === true)), `after ${((Date.now() - tFlip) / 1000).toFixed(0)} s; chain time is MINT_START ${afterFlip - MINT_START >= 0 ? '+' : ''}${afterFlip - MINT_START} s`);
  await sleep(1500);
  sols = await solutions();
  R.check('opening', `at the opening the level is ${LAUNCH} bits: both locks wait for the level, nothing can be sent`, sols.length === 2 && sols.every((x) => x.tag === 'waiting for level' && !x.canMint) && s.wallet.sent.length === sentBefore, sols.map((x) => `${x.label}: ${x.tag}`).join(' | '));
  R.check('opening', 'each lock says when the falling level reaches it', sols.every((x) => /accepted in about \d+:\d+/.test(x.text)), (/accepted in about [\d:]+/.exec(sols[0]?.text ?? '')?.[0] ?? ''));
  await s.go('/');
  const homeOpen = await s.waitText(/Minting is open/i, 20_000);
  R.check('opening', 'home page: countdown gone, "Minting is open"', homeOpen && !/Minting opens in/i.test(await s.text()), '');

  // ================================================================================ 6. the level falls; first mint
  await s.go('/mine');
  await warpUntilAccepted(BIG);
  ok = await page.waitForFunction((b) => [...document.querySelectorAll('article[aria-label^="Solved"]')].some((a) => a.getAttribute('aria-label').includes(`${b}-bit`) && a.querySelector('.tag')?.textContent === 'ready to mint'), { timeout: 40_000 }, BIG).then(() => true, () => false);
  const since = (await chainNow()) - MINT_START;
  R.check('mint', `the ${BIG}-bit lock becomes mintable when the level has fallen to it`, ok, `${(since / 60).toFixed(0)} min after MINT_START (SPEC: (${LAUNCH} - ${BIG}) x 4 min = ${(LAUNCH - BIG) * 4} min)`);
  // the wallet is still on Base: the site must switch it; and the first request is refused in the wallet
  const sent0 = s.wallet.sent.length;
  s.wallet.rejectNext = true;
  let r = await pressMint(A, { match: `${BIG}-bit` });
  R.check('wallet', 'wrong network at mint time: the site switches the wallet to chain 1 before sending', (await page.evaluate(() => window.__wallet.state.chainId)) === 1, '');
  R.check('wallet', 'rejected in the wallet: explained, nothing sent, lock kept', !r.ok && /rejected/i.test(r.text) && s.wallet.sent.length === sent0 + 1 && lastTx()?.outcome === 'rejected' && (await solutions()).some((x) => x.canMint), /rejected/i.test(r.text) ? r.text : `${r.text} | fork errors: ${JSON.stringify(h.rpcErrors.slice(-2))} | console: ${s.errors.slice(-2).join(' / ')}`);
  R.check('wallet', 'the page showed what was being signed (target, network, call)', !!lastTx()?.previewOnScreen && lastTx().previewText.includes(C.address) && /mint\(/.test(lastTx().previewText) && /Ethereum/.test(lastTx().previewText), (lastTx()?.previewText ?? '').slice(0, 140));
  r = await pressMint(A, { match: `${BIG}-bit` });
  let rc = await noteGas(`mint #1 (${BIG}-bit lock, first mint, epoch 0)`, lastTx());
  R.check('mint', 'mint #1 through the page at the launch level', r.ok && rc?.status === 'success' && (await total()) === 1n && isAddressEqual(await rd(C, 'ownerOf', [1n]), A), r.text.slice(0, 100));
  R.check('mint', 'value = mintPrice, gas limit = node estimate + 50 %', BigInt(lastTx().value) === BigInt(manifest.constants.priceEpoch0Wei) && Math.abs(gasNotes.at(-1).limit - Math.floor(gasNotes.at(-1).estimate * 1.5)) <= 1, `value ${formatEther(BigInt(lastTx().value))} ETH, estimate ${gasNotes.at(-1).estimate}, limit ${gasNotes.at(-1).limit}, used ${gasNotes.at(-1).used}`);

  // ================================================================================ 7. sealed art, reveal
  ticking = false;
  await s.go('/nft/1');
  ok = await s.waitText(/Sealed: the seed is not fixed yet/, 20_000);
  const imgSrc = () => page.evaluate(() => document.querySelector('.art-frame img')?.getAttribute('src') ?? '');
  const chainImage = async (id) => JSON.parse(Buffer.from((await pc.readContract({ ...C, functionName: 'tokenURI', args: [id], gas: 30_000_000n })).split(',')[1], 'base64').toString('utf8')).image;
  await s.waitText(/Image and metadata returned by the contract/, 20_000);
  R.check('art', '#1 is shown sealed, image = tokenURI image of the mainnet renderer', ok && (await imgSrc()) === (await chainImage(1n)), '');
  await mineBlocks(2);
  ok = await s.click('button', /^Reveal$/, { timeout: 30_000 });
  ok = ok && (await s.waitText(/Revealed\.\s*0x|Revealed\./, 30_000));
  rc = await noteGas('reveal(1)', lastTx());
  await s.waitText(/Byte-identical to the reference renderer/, 20_000);
  R.check('art', 'reveal #1 through the page; the image equals the JS reference renderer byte for byte', ok && rc?.status === 'success' && (await rd(C, 'seedOf', [1n]))[1] === true && (await imgSrc()) === (await chainImage(1n)) && /Byte-identical to the reference renderer/.test(await s.text()), '');
  if (outDir) await s.shot(join(outDir, 'm1-nft-revealed.png'));
  ticking = true;

  // ================================================================================ 8. down to the floor: the pre-mined 54-bit lock
  await warpUntilAccepted(START);
  await s.go('/mine');
  r = await pressMint(A, { match: `${START}-bit` });
  rc = await noteGas(`mint #2 (${START}-bit lock mined before the opening)`, lastTx());
  R.check('mint', `the ${START}-bit lock mined before MINT_START mints once the level is at the floor`, r.ok && rc?.status === 'success' && (await total()) === 2n, `${(((await chainNow()) - MINT_START) / 60).toFixed(0)} min after MINT_START`);

  // ================================================================================ 9. second account; epoch 0 fills up; third account into epoch 1
  ok = await connectAs(B);
  await warpUntilAccepted(START);
  const mB = await mineLock(START);
  timings.second54 = mB.ms;
  await warpUntilAccepted(START);
  r = await pressMint(B);
  rc = await noteGas('mint #3 (second account)', lastTx());
  R.check('accounts', 'second account: connect, mine, mint #3', ok && mB.ok && r.ok && rc?.status === 'success' && isAddressEqual(await rd(C, 'ownerOf', [3n]), B), `${(mB.ms / 1000).toFixed(1)} s to solve`);
  for (let id = 4n; id <= 8n; id++) { await warpUntilAccepted(START); await competitorMint(); }
  R.check('accounts', 'epoch 0 is full (8 mints; 5 by another miner, sent to the fork directly)', (await total()) === 8n && Number(await rd(C, 'requiredBits')) >= START + 2, `required now ${await rd(C, 'requiredBits')} bits, price ${formatEther(await rd(C, 'mintPrice'))} ETH`);
  const okConn = await connectAs(Cc);
  await s.go('/mine');
  const okPrice = await s.waitText(/Mint price\s*0\.00016 ETH/i, 30_000);
  const mineText = await s.text();
  R.check('accounts', 'the Mine page shows epoch 1: floor 56 bits, price 0.00016 ETH', okConn && okPrice && /Epoch\s*1\b/i.test(mineText) && /floor 56 bits/i.test(mineText), `connected ${okConn}, price ${okPrice}; ${(/Epoch[^\n]*\n?[^\n]*/i.exec(mineText)?.[0] ?? '').replace(/\s+/g, ' ').slice(0, 80)}`);
  await warpUntilAccepted(START + 2);
  const mC = await mineLock(START + 2);
  timings.epoch1_56 = mC.ms;
  await warpUntilAccepted(START + 2);
  r = await pressMint(Cc);
  rc = await noteGas('mint #9 (third account, first mint of epoch 1)', lastTx());
  R.check('accounts', 'third account mints #9, the first of epoch 1, for 0.00016 ETH', mC.ok && r.ok && rc?.status === 'success' && BigInt(lastTx().value) === 160_000_000_000_000n && isAddressEqual(await rd(C, 'ownerOf', [9n]), Cc), `${(mC.ms / 1000).toFixed(1)} s to solve ${START + 2} bits`);
  await connectAs(B);
  await warpUntilAccepted(START + 2);
  const mB2 = await mineLock(START + 2);
  await warpUntilAccepted(START + 2);
  r = await pressMint(B);
  rc = await noteGas('mint #10 (second account, epoch 1)', lastTx());
  R.check('accounts', 'second account mints #10 in epoch 1', mB2.ok && r.ok && rc?.status === 'success' && (await total()) === 10n, '');

  // ================================================================================ 10. rent, claim
  const want = 2n * K.RENT_STEP;
  R.check('rent', 'an epoch-0 token has earned 0.000014 ETH per epoch-1 mint', (await rd(C, 'claimable', [1n])) === want, `${formatEther(want)} ETH`);
  await connectAs(A);
  await s.go('/nft/1');
  ok = await s.waitText(new RegExp(`Claim ${formatEther(want).replace('.', '\\.')} ETH`), 40_000);
  const a0 = await pc.getBalance({ address: A });
  await s.click('button', /^Claim 0\.0/);
  ok = ok && (await s.waitText(/Rent sent\./, 40_000));
  rc = await noteGas('claim(1)', lastTx());
  R.check('rent', 'claim #1 through the token page pays the owner exactly claimable', ok && rc?.status === 'success' && (await pc.getBalance({ address: A })) - a0 + rc.gasUsed * rc.effectiveGasPrice === want && (await rd(C, 'claimable', [1n])) === 0n, `${formatEther(want)} ETH to ${short(A)}`);

  // ================================================================================ 11. burn
  await connectAs(Cc);
  await s.go('/nft/9');
  await s.waitText(/Burn allowed/, 20_000);
  await h.warp(K.BURN_DELAY + 5, [page]);
  await s.go('/collection');
  await s.go('/nft/9');
  ok = await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /^Burn…/.test(b.textContent) && !b.disabled), { timeout: 40_000 }).then(() => true, () => false);
  const reward = await rd(C, 'burnReward', [9n]);
  const pq0 = await rd(T, 'balanceOf', [Cc]);
  await s.click('button', /^Burn…/);
  await sleep(400);
  await page.evaluate(() => document.querySelector('dialog input[type=checkbox]')?.click());
  ok = ok && (await s.click('dialog button', /^Burn NFT #9/));
  ok = ok && (await s.waitText(/Burned\./, 40_000));
  rc = ok ? await noteGas('burn(9) in its own epoch', lastTx()) : null;
  const ev = rc ? parseEventLogs({ abi: C.abi, logs: rc.logs, eventName: 'Burned' })[0]?.args : null;
  R.check('burn', 'burn #9 through the page: 1,000 PQ to the owner', ok && rc?.status === 'success' && reward === K.BURN_BASE && (await rd(T, 'balanceOf', [Cc])) - pq0 === reward && ev?.reward === reward && (await rd(C, 'totalBurned')) === 1n, `${formatEther((await rd(T, 'balanceOf', [Cc])) - pq0)} PQ`);

  // ================================================================================ 12. token page before the gate; admin
  await s.go('/token');
  await s.waitText(/Before the opening/, 20_000);
  const tok = await s.text();
  R.check('token', 'Token page: pool closed, 10 of 1,016, no trade link, liquidity wording without a testnet caveat', /10\s*\/\s*1,016/.test(tok.replace(/\n/g, ' ')) && /its liquidity can never be removed\./.test(tok) && !(await page.$('[data-testid=trade-slot]')) && !/Trade PQ/.test(tok), '');
  await s.go('/admin');
  R.check('admin', 'the hidden route is the not-found page for an ordinary account', (await s.waitText(/Page not found/, 10_000)) && !(await s.text()).includes('Pool and project'), '');
  await connectAs(DEPLOYER);
  ok = await s.waitText(/Pool and project/i, 15_000);
  await sleep(800);
  const admin = await page.evaluate(() => document.querySelector('main')?.innerText ?? '');
  const adminButtons = (await page.evaluate(() => [...document.querySelectorAll('main button')].map((b) => b.textContent.trim()))).join('|');
  R.check('admin', 'the deployer sees it: Open pool (disabled before the gate) and the three maintenance calls; no sweep on mainnet', ok && /to go\)/.test(admin) && !/sweep|Sepolia|testnet/i.test(admin) && adminButtons === 'Open pool|Withdraw project share|Run buyback|Unwrap royalties' && /pool is not open/.test(admin) && /holds no WETH/.test(admin) && (await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Open pool$/.test(b.textContent))?.disabled === true)), `buttons: ${adminButtons}; ${(/Possible once[^\n]*/.exec(admin)?.[0] ?? '').slice(0, 80)}; ${(/[^.]*(sweep|Sepolia|testnet)[^.]*/i.exec(admin)?.[0] ?? '').slice(0, 100)}`);

  // ================================================================================ 13. hygiene
  const noise = s.errors.filter((e) => !/Failed to load resource|net::ERR_FAILED|status of 4\d\d/.test(e));
  R.check('hygiene', 'no console error on any page', noise.length === 0, noise.slice(0, 3).join(' | '));
  R.check('hygiene', 'no CSP violation', (await s.csp()).length === 0, (await s.csp()).slice(0, 3).join(' | '));
  R.check('hygiene', 'the site never asked for a signature (personal_sign, typed data)', s.wallet.forbidden.length === 0, s.wallet.forbidden.join(','));
  R.check('hygiene', 'every gas limit the site proposed covered the gas used', gasNotes.filter((g) => g.status === 'success').every((g) => g.used <= g.limit), `${gasNotes.length} transactions`);
  R.check('hygiene', 'no transaction of the site reverted on chain (in particular none with NotStarted)', (await h.settle()).filter((t) => t.receipt).every((t) => t.receipt.status === 'success'), `${h.txLog.filter((t) => t.hash).length} sent`);
  R.check('hygiene', 'reads stayed on the fork', true, h.blocked.size ? `requests to public endpoints blocked by the harness: ${[...h.blocked].join(', ')}` : 'no request to a public endpoint was attempted');
} catch (e) {
  R.check('run', 'completed', false, (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e)).slice(0, 400));
  if (s && outDir) await s.shot(join(outDir, 'm1-failure.png'));
  if (s) console.log('page text at failure:', (await s.text().catch(() => '')).slice(0, 1500));
} finally {
  clearInterval(ticker);
  await solver.close().catch(() => {});
  await h.close().catch(() => {});
}

console.log('\nMining in the page (this machine):', JSON.stringify(timings, null, 1));
console.log('\nGas under the fork\'s rules (anvil --hardfork osaka): the node estimate the site used, the limit it sent, the gas used');
for (const g of gasNotes) console.log(`  ${g.what.padEnd(62)} estimate ${String(g.estimate).padStart(8)}  limit ${String(g.limit).padStart(8)}  used ${String(g.used).padStart(8)}  ${g.status}`);
console.log(`\nM1: ${R.summary()} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
if (outDir) writeFileSync(join(outDir, 'm1-result.json'), JSON.stringify({ checks: R.rows, gas: gasNotes, timings }, null, 1));
process.exit(R.failed ? 1 : 0);
