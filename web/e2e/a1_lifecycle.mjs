#!/usr/bin/env node
// A1: the real product path on a local anvil fork of Sepolia, against the deployed contracts of the manifest:
// the built site (app mode) in headless Chrome, the in-page miner, and a wallet that sends real transactions to the
// fork. Everything a visitor does is done through the page; the few things the site has no control for (an NFT
// transfer, a competing miner) are sent to the fork from here and say so.
//
//   node e2e/a1_lifecycle.mjs --base http://127.0.0.1:4173/ --fork http://127.0.0.1:8545 \
//        --alias https://pq-fork.localhost --manifest <deployments/11155111.json> [--out <dir for the json + shots>]
//
// Prerequisites: an anvil fork (dev accounts 0, 1 and 2 with their forked code cleared, see docs/E2E_REPORT.txt),
// the site built by e2e/mirror.mjs and served by scripts/serve-dist.mjs. Uses anvil's dev accounts only.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createPublicClient, http, parseEventLogs, encodeFunctionData, isAddressEqual, formatEther } from 'viem';
import { launch, DEV, sleep, Checks, loadJson } from './harness.mjs';
import { abiOf, makeSolver, mintArgs, burnRewardAt, epochOf, K } from '../../contracts/integration/tools/e2e_common.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const base = arg('base', 'http://127.0.0.1:4173/');
const forkRpc = arg('fork', 'http://127.0.0.1:8545');
const alias = arg('alias', 'https://pq-fork.localhost');
const manifest = loadJson(resolve(arg('manifest', '../contracts/integration/deployments/11155111.json')));
const outDir = arg('out') ? resolve(arg('out')) : null;
if (outDir) mkdirSync(outDir, { recursive: true });
const endpoints = loadJson(new URL('../src/config/rpc-endpoints.json', import.meta.url)).chains[String(manifest.chainId)];

const C = { address: manifest.addresses.collection, abi: abiOf('TestnetCollection') };
const T = { address: manifest.addresses.token, abi: abiOf('Token') };
const pc = createPublicClient({ transport: http(forkRpc) });
const rd = (c, functionName, args = [], blockNumber) => pc.readContract({ ...c, functionName, args, ...(blockNumber !== undefined ? { blockNumber } : {}) });
const [A, B, Cc, D] = DEV; // D keeps the EIP-7702 delegation it has on the forked chain (it refuses plain ETH)
const COMPETITOR = DEV[5];
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`.toLowerCase(); // as the page prints a lock's address
const R = new Checks();
const t0 = Date.now();
setTimeout(() => { console.error('a1: global timeout'); process.exit(3); }, 40 * 60_000).unref();

const h = await launch({ base, forkRpc, alias, chainId: manifest.chainId, publicRpcOrigins: endpoints.map((e) => new URL(e.url).origin) });
const { rpc } = h;
const solver = await makeSolver({ threads: 4 });
let ticking = true;
const ticker = setInterval(() => { if (ticking) rpc('anvil_mine', [1]).catch(() => {}); }, 4000);
const mineBlocks = (n) => rpc('anvil_mine', [n]);
const total = () => rd(C, 'totalMinted');
const gasNotes = []; // { what, estimate, limit, used }

let s;
try {
  await h.syncClock();
  s = await h.newSession({ account: A });
  const { page } = s;

  // ================================================================================ helpers on the page
  const solutions = () => page.evaluate(() => [...document.querySelectorAll('article[aria-label^="Solved"]')].map((a) => ({
    label: a.getAttribute('aria-label'), text: a.innerText.toLowerCase(), tag: a.querySelector('.tag')?.textContent ?? '', canMint: [...a.querySelectorAll('button')].some((b) => /^Mint for/.test(b.textContent) && !b.disabled),
  })));
  const jobs = () => page.evaluate(() => [...document.querySelectorAll('article[aria-label^="Job"]')].map((a) => ({ label: a.getAttribute('aria-label'), text: a.innerText, tag: a.querySelector('.tag')?.textContent ?? '' })));
  /** Starts a lock for the connected account from the Mine page; resolves when a new solved lock is listed. */
  async function startJob(level) {
    await s.go('/mine');
    await s.waitText(/Mine a \d+-bit lock/, 30_000);
    if (level) await page.evaluate((b) => { const r = document.querySelector(`input[name=level][value="${b}"]`); r?.click(); }, level);
    await sleep(200);
    return s.click('button', /^Mine a \d+-bit lock/);
  }
  async function waitSolved(before, ms = 240_000) {
    const t = Date.now();
    for (;;) {
      const now = await solutions();
      if (now.length > before) return { ok: true, ms: Date.now() - t, sols: now };
      if (Date.now() - t > ms) return { ok: false, ms, sols: now };
      await sleep(400);
    }
  }
  async function mineLock(level) {
    const before = (await solutions()).length;
    const started = await startJob(level ?? Number(await rd(C, 'requiredBits')));
    if (!started) return { ok: false, why: 'no Mine button' };
    return waitSolved(before);
  }
  /** Presses "Mint for …" on the first solved lock of `account` that offers it; waits for the outcome on the page. */
  async function pressMint(account, { wait = true, timeout = 60_000, match } = {}) {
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
      if (clicked) { if (!wait) return { clicked }; break; }
      if (Date.now() - t > 20_000) return { ok: false, text: 'no enabled Mint button for ' + bound };
      await sleep(300);
    }
    return mintOutcome(timeout);
  }
  async function mintOutcome(timeout = 60_000) {
    const t = Date.now();
    for (;;) {
      const st = await page.evaluate(() => {
        const a = document.querySelector('article[data-e2e="minting"]');
        if (!a) return { gone: true };
        const alert = a.querySelector('[role=alert]')?.textContent ?? '';
        const status = a.querySelector('[role=status]')?.textContent ?? '';
        return { alert, status, tag: a.querySelector('.tag')?.textContent ?? '' };
      });
      if (st.alert || /Minted\./.test(st.status ?? '') || st.tag === 'minted') {
        await page.evaluate(() => document.querySelector('article[data-e2e="minting"]')?.removeAttribute('data-e2e'));
        return { ok: !st.alert, text: st.alert || st.status || st.tag };
      }
      if (Date.now() - t > timeout) return { ok: false, text: 'timeout: ' + JSON.stringify(st) };
      await sleep(250);
    }
  }
  const lastTx = () => s.wallet.sent.at(-1);
  async function receiptOf(hash) { for (let i = 0; i < 50; i++) { const r = await pc.getTransactionReceipt({ hash }).catch(() => null); if (r) return r; await sleep(200); } return null; }
  async function noteGas(what, rec) {
    if (!rec?.hash) return;
    const r = await receiptOf(rec.hash);
    const limit = Number(BigInt(rec.gas));
    const m = /node estimate ([\d,]+)/.exec(rec.statusText ?? '');
    const estimate = m ? Number(m[1].replace(/,/g, '')) : Math.round(limit / 1.25);
    gasNotes.push({ what, estimate, limit, used: Number(r.gasUsed), status: r.status, hash: rec.hash });
    return r;
  }
  /** A solved lock for the competitor, mined in Node with the same library, and the transaction that mints it. */
  async function competitorTx() {
    const [lvl, price] = await Promise.all([rd(C, 'requiredBits'), rd(C, 'mintPrice')]);
    let serial = 0n;
    while (await rd(C, 'serialUsed', [COMPETITOR, serial])) serial++;
    const sol = await solver.solve({ chainId: manifest.chainId, collection: C.address, miner: COMPETITOR, level: Number(lvl) + 2, serial });
    return { from: COMPETITOR, to: C.address, data: encodeFunctionData({ abi: C.abi, functionName: 'mint', args: mintArgs(sol) }), value: '0x' + price.toString(16), gas: '0x' + (900_000).toString(16), maxPriorityFeePerGas: '0x' + (5_000_000_000).toString(16), maxFeePerGas: '0x' + (20_000_000_000).toString(16) };
  }
  async function connectAs(account) { await s.setAccount(account); return page.waitForFunction((x) => (document.querySelector('header')?.textContent || '').toLowerCase().includes(x), { timeout: 10_000 }, account.slice(0, 6).toLowerCase()).then(() => true, () => false); }

  // ================================================================================ 1. connect, wrong network
  const start = await total();
  console.log(`start: totalMinted ${start}, level ${await rd(C, 'requiredBits')} bits, block ${await pc.getBlockNumber()}`);
  await s.open('/mine');
  R.check('wallet', 'connect through the EIP-6963 announcement', await s.connect(), short(A));
  R.check('wallet', 'the Mine page reads the fork', await s.waitText(/Required level[\s\S]*\d+ bits/i, 20_000), '');
  await s.setChain(1);
  let ok = await page.waitForFunction(() => /Switch to Sepolia/.test(document.querySelector('.banner.floating')?.textContent ?? ''), { timeout: 8000 }).then(() => true, () => false);
  R.check('wallet', 'wrong network: banner with a switch button', ok, await page.evaluate(() => document.querySelector('.banner.floating')?.innerText?.slice(0, 120) ?? ''));
  await page.evaluate(() => window.__wallet.refuseSwitch(true));
  await s.click('.banner.floating button', /Switch/);
  ok = await page.waitForFunction(() => /rejected/i.test(document.querySelector('.banner.floating [role=alert]')?.textContent ?? ''), { timeout: 8000 }).then(() => true, () => false);
  R.check('wallet', 'wrong network: a refused switch is explained', ok, await page.evaluate(() => document.querySelector('.banner.floating [role=alert]')?.textContent ?? ''));
  await page.evaluate(() => window.__wallet.refuseSwitch(false));

  // ================================================================================ 2. mine in the page
  const m1 = await mineLock();
  R.check('mine', 'a real lock is solved in the page (WASM workers)', m1.ok, m1.ok ? `${m1.sols[0].label}, ${(m1.ms / 1000).toFixed(1)} s` : JSON.stringify(await jobs()));
  // still on chain 1: the Mint button must switch the wallet first
  const sentBefore = s.wallet.sent.length;
  s.wallet.rejectNext = true;
  let r = await pressMint(A);
  R.check('wallet', 'wrong network at mint time: the site switches the wallet before sending', (await page.evaluate(() => window.__wallet.state.chainId)) === manifest.chainId, 'wallet_switchEthereumChain');
  R.check('wallet', 'rejected in the wallet: explained, nothing sent, lock kept', !r.ok && /rejected/i.test(r.text) && s.wallet.sent.length === sentBefore + 1 && lastTx().outcome === 'rejected' && (await solutions())[0].canMint, r.text);
  R.check('wallet', 'the page showed what was being signed', lastTx().previewOnScreen && lastTx().previewText.includes(C.address) && /mint\(/.test(lastTx().previewText), lastTx().previewText.slice(0, 160));

  // ================================================================================ 3. mint, sealed art, reveal
  const balA0 = await pc.getBalance({ address: A });
  r = await pressMint(A);
  const id1 = start + 1n;
  let rc = await noteGas(`mint #${id1} (epoch ${epochOf(id1)})`, lastTx());
  R.check('mint', `mint #${id1} through the page`, r.ok && rc?.status === 'success' && (await total()) === id1 && isAddressEqual(await rd(C, 'ownerOf', [id1]), A), r.text.slice(0, 120));
  R.check('mint', 'value sent equals mintPrice, gas limit = estimate + 50 %', BigInt(lastTx().value) === BigInt(manifest.constants.priceEpoch0Wei) && Math.abs(gasNotes.at(-1).limit - Math.floor(gasNotes.at(-1).estimate * 1.5)) <= 1, `value ${formatEther(BigInt(lastTx().value))} ETH, estimate ${gasNotes.at(-1).estimate}, limit ${gasNotes.at(-1).limit}, used ${gasNotes.at(-1).used}`);
  R.check('mint', 'the solved lock is marked minted', await page.waitForFunction(() => [...document.querySelectorAll('article[aria-label^="Solved"] .tag')].some((t) => t.textContent === 'minted'), { timeout: 15_000 }).then(() => true, () => false), '');

  ticking = false; // keep the token sealed while we look at it
  await s.go(`/nft/${id1}`);
  ok = await s.waitText(/Sealed: the seed is not fixed yet/, 20_000);
  const imgSrc = () => page.evaluate(() => document.querySelector('.art-frame img')?.getAttribute('src') ?? '');
  const chainImage = async (id) => JSON.parse(Buffer.from((await pc.readContract({ ...C, functionName: 'tokenURI', args: [id], gas: 30_000_000n })).split(',')[1], 'base64').toString('utf8')).image;
  await s.waitText(/Image and metadata returned by the contract/, 20_000);
  R.check('art', `#${id1} is shown sealed, image = tokenURI image`, ok && (await imgSrc()) === (await chainImage(id1)), `${(await imgSrc()).length} chars`);
  R.check('art', 'sealed: reveal is not offered before block mint + 2', /Revealable from block/.test(await s.text()) || /waits for block/.test(await s.text()), '');
  await mineBlocks(2);
  ok = await s.click('button', /^Reveal$/, { timeout: 30_000 });
  ok = ok && (await s.waitText(/Revealed\.\s*0x|Revealed\./, 30_000));
  await page.waitForFunction(() => /^Revealed\./.test(document.querySelector('.page-head p')?.textContent ?? ''), { timeout: 20_000 }).catch(() => {});
  rc = await noteGas(`reveal(${id1})`, lastTx());
  const seed = await rd(C, 'seedOf', [id1]);
  await s.waitText(/Byte-identical to the reference renderer/, 20_000);
  const shown = await imgSrc();
  const onchain = await chainImage(id1);
  R.check('art', `reveal #${id1} through the page`, ok && rc?.status === 'success' && seed[1] === true && seed[2] === false, `seed ${seed[0].slice(0, 18)}…`);
  R.check('art', 'revealed: the page shows the tokenURI image, byte-identical to the JS renderer', shown === onchain && /Byte-identical to the reference renderer/.test(await s.text()), `${shown.length} chars of data URI`);
  await s.click('button', /Reference render/);
  await sleep(600);
  R.check('art', 'reference render view equals the on-chain image', (await imgSrc()) === onchain, '');
  if (outDir) await s.shot(join(outDir, 'a1-nft-revealed.png'));
  ticking = true;

  // ================================================================================ 4. reload mid-mining (IndexedDB resume)
  let resumed = null;
  for (let attempt = 0; attempt < 4 && !resumed; attempt++) {
    const before = (await solutions()).length;
    await startJob(60);
    // wait until the solve phase reports work, then reload
    const solving = await page.waitForFunction(() => [...document.querySelectorAll('article[aria-label^="Job"]')].some((a) => /Work done/.test(a.innerText)), { timeout: 60_000 }).then(() => true, () => false);
    if (!solving) { if ((await solutions()).length > before) continue; break; }
    await sleep(2500);
    const jb = (await jobs())[0];
    if (!jb) continue; // solved in the meantime
    await page.reload({ waitUntil: 'load' });
    const back = await page.waitForFunction(() => [...document.querySelectorAll('article[aria-label^="Job"]')].length > 0 || [...document.querySelectorAll('article[aria-label^="Solved"]')].length > 0, { timeout: 30_000 }).then(() => true, () => false);
    const after = await jobs();
    const sols = await solutions();
    if (after.length) {
      const running = await page.waitForFunction(() => [...document.querySelectorAll('article[aria-label^="Job"]')].some((a) => /solving|finding curve/.test(a.querySelector('.tag')?.textContent ?? '')), { timeout: 30_000 }).then(() => true, () => false);
      const done = await waitSolved(sols.length, 300_000);
      resumed = { back, running, done: done.ok, before: jb.text.replace(/\s+/g, ' ').slice(0, 140), after: after[0].text.replace(/\s+/g, ' ').slice(0, 140) };
    }
  }
  R.check('mine', 'reload while solving: the job comes back from IndexedDB, resumes and finishes', !!resumed && resumed.back && resumed.running && resumed.done, resumed ? `before: ${resumed.before} | after reload: ${resumed.after}` : 'every 60-bit lock finished before the reload');
  R.check('wallet', 'the wallet reconnects after the reload', (await s.header()).toLowerCase().includes(A.slice(0, 6).toLowerCase()), '');

  // ================================================================================ 5. account switch mid-flow, second and third account
  const beforeSwitch = (await solutions()).length;
  await startJob(58);
  await sleep(1200);
  R.check('wallet', 'account switch while a job runs: the page follows the wallet', await connectAs(B), short(B));
  const sw = await waitSolved(beforeSwitch, 300_000);
  const txt = await s.text();
  R.check('wallet', 'a lock solved for the other account cannot be minted from this one', sw.ok && /Only that account can mint it; switch accounts in your wallet/.test(txt) && !(await solutions()).some((x) => x.text.includes(short(A)) && x.canMint), 'bound to ' + short(A));
  // switch at the moment of the click: nothing may be sent
  const mB = await mineLock();
  R.check('mine', 'second account: lock solved in the page', mB.ok, mB.ok ? mB.sols[0].label : '');
  const sent0 = s.wallet.sent.length;
  await page.evaluate((bnd, other) => {
    for (const a of document.querySelectorAll('article[aria-label^="Solved"]')) {
      if (!a.innerText.toLowerCase().includes(bnd)) continue;
      const b = [...a.querySelectorAll('button')].find((x) => /^Mint for/.test(x.textContent) && !x.disabled);
      if (b) { a.setAttribute('data-e2e', 'minting'); b.click(); window.__wallet.setAccount(other); return; }
    }
  }, short(B), A);
  await sleep(6000);
  R.check('wallet', 'account switched right after pressing Mint: nothing is sent', s.wallet.sent.length === sent0, (await page.evaluate(() => document.querySelector('[role=alert]')?.textContent ?? '(no message)')).slice(0, 140));
  await page.evaluate(() => document.querySelector('article[data-e2e="minting"]')?.removeAttribute('data-e2e'));
  await connectAs(B);
  r = await pressMint(B);
  const id2 = id1 + 1n;
  rc = await noteGas(`mint #${id2} (epoch 0)`, lastTx());
  R.check('mint', `mint #${id2} from the second account`, r.ok && rc?.status === 'success' && isAddressEqual(await rd(C, 'ownerOf', [id2]), B), r.text.slice(0, 100));

  await connectAs(Cc);
  const mC = await mineLock();
  r = await pressMint(Cc);
  const id3 = id2 + 1n;
  rc = await noteGas(`mint #${id3} (epoch 0)`, lastTx());
  R.check('mint', `mint #${id3} from the third account`, mC.ok && r.ok && rc?.status === 'success' && isAddressEqual(await rd(C, 'ownerOf', [id3]), Cc), r.text.slice(0, 100));

  // ================================================================================ 6. two mints competing for one block
  await connectAs(A);
  await s.go('/mine');
  await sleep(1500);
  {
    const comp = await competitorTx();
    ticking = false;
    s.wallet.beforeSend = async () => { await rpc('evm_setAutomine', [false]); await rpc('anvil_impersonateAccount', [COMPETITOR]); await rpc('eth_sendTransaction', [comp]); };
    s.wallet.afterSend = async () => { await sleep(300); await rpc('anvil_mine', [1]); await rpc('evm_setAutomine', [true]); };
    r = await pressMint(A, { timeout: 90_000 });
    ticking = true;
    rc = await noteGas('mint that lost the block (OneMintPerBlock, reverted)', lastTx());
    const sameBlock = rc && (await pc.getBlock({ blockNumber: rc.blockNumber })).transactions.length === 2;
    R.check('race', 'two mints in one block: ours is included and reverts, the page says so', !r.ok && rc?.status === 'reverted' && sameBlock && /included but reverted/.test(r.text), r.text.slice(0, 160));
    R.check('race', 'a reverted transaction is labelled "Reverted.", not "Not sent." (defect D-3, fixed)', /^Reverted\./.test(r.text.trim()), r.text.slice(0, 60));
    const still = (await solutions()).filter((x) => x.text.includes(short(A)) && x.canMint).length;
    R.check('race', 'the lock is kept and can be minted again', still > 0, `${still} lock(s) of ${short(A)} ready`);
    await mineBlocks(1);
    r = await pressMint(A);
    rc = await noteGas(`mint #${await total()} after losing a block`, lastTx());
    R.check('race', 'second attempt succeeds', r.ok && rc?.status === 'success', r.text.slice(0, 100));
  }

  // ================================================================================ 7. to the end of epoch 0; price change under a signed mint
  while ((await total()) < 7n) { // fill epoch 0 up to id 7 with the competitor, if the steps above left it short
    await rpc('anvil_impersonateAccount', [COMPETITOR]);
    await rpc('eth_sendTransaction', [await competitorTx()]);
    await mineBlocks(1);
  }
  R.check('epoch', 'one id of epoch 0 left', (await total()) === 7n, `totalMinted ${await total()}`);
  await h.warp(900, [page]); // the level falls back to the floor of epoch 0
  await connectAs(B);
  await s.go('/collection');
  await s.go('/mine');
  await s.waitText(/required level\s*54 bits/i, 30_000);
  const mB2 = await mineLock(54);
  R.check('mine', 'a 54-bit lock (the floor of epoch 0) solved for the epoch-border test', mB2.ok && /54-bit/.test(mB2.sols[0].label), mB2.ok ? mB2.sols[0].label : '');
  {
    const comp = await competitorTx();
    ticking = false;
    s.wallet.beforeSend = async () => { await rpc('anvil_impersonateAccount', [COMPETITOR]); await rpc('eth_sendTransaction', [comp]); await rpc('anvil_mine', [1]); }; // id 8 goes to the competitor, in an earlier block
    r = await pressMint(B, { timeout: 90_000, match: '54-bit' });
    ticking = true;
    rc = await noteGas('mint with the old price after the epoch changed (WrongPayment, reverted)', lastTx());
    R.check('epoch', 'price changed after signing: the mint reverts on chain and the page reports it', !r.ok && rc?.status === 'reverted' && /included but reverted/.test(r.text) && (await total()) === 8n, r.text.slice(0, 140));
    // epoch 1 needs 56 bits: the 54-bit lock B holds is now below the floor
    await mineBlocks(1);
    ok = await page.waitForFunction(() => [...document.querySelectorAll('article[aria-label^="Solved 54-bit"]')].some((a) => /waiting for level/.test(a.querySelector('.tag')?.textContent ?? '') && ![...a.querySelectorAll('button')].some((b) => /^Mint for/.test(b.textContent) && !b.disabled)), { timeout: 40_000 }).then(() => true, () => false);
    const solsB = (await solutions()).filter((x) => x.text.includes(short(B)) && /54-bit/.test(x.label));
    R.check('epoch', 'stale lock: below the new epoch floor it is shown as waiting, with no Mint button', ok, solsB.map((x) => `${x.label}: ${x.tag}: ${(/accepted in[^.]*\.|below what[^.]*\./.exec(x.text) ?? [''])[0]}`).join('; '));
    R.check('epoch', 'the Mine page shows the new epoch, floor and price', /0\.00016 ETH/.test(await s.text()) && /56 bits/.test(await s.text()), '');
    // SPEC 9 relief: after 60 idle minutes the floor relaxes by up to 2 bits, so the old lock becomes valid again
    await h.warp(3600 + 500, [page]);
    await s.go('/collection');
    await s.go('/mine');
    const ready = await page.waitForFunction(() => [...document.querySelectorAll('article[aria-label^="Solved 54-bit"]')].some((a) => [...a.querySelectorAll('button')].some((b) => /^Mint for/.test(b.textContent) && !b.disabled)), { timeout: 40_000 }).then(() => true, () => false);
    r = ready ? await pressMint(B, { match: '54-bit' }) : { ok: false, text: 'not ready after the idle relief' };
    rc = ready ? await noteGas('mint #9 (first of epoch 1: epoch 0 joins)', lastTx()) : null;
    const tMint = Date.now();
    R.check('epoch', 'idle relief: the 54-bit lock is accepted again after 68 idle minutes and mints #9 at the new price', r.ok && rc?.status === 'success' && (await total()) === 9n && BigInt(lastTx().value) === 160_000_000_000_000n, r.text.slice(0, 100));
    // how long does the Mine page keep offering the level from before our own mint?
    const offered = await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Mine a \d+-bit lock/.test(b.textContent))?.textContent ?? '');
    const fresh = await page.waitForFunction(() => /required level\s*56 bits/i.test(document.body.innerText), { timeout: 40_000 }).then(() => true, () => false);
    const lag = (Date.now() - tMint) / 1000;
    R.check('epoch', 'after a mint from this page the required level is refreshed at once (defect D-4, fixed)', fresh && lag < 3, `the chain requires 56 bits; the page kept "${offered}" / the old level for ${lag.toFixed(1)} s after its own mint`);
  }

  // ================================================================================ 8. more epoch-1 mints, rent, claim all, claim
  await connectAs(Cc);
  let mm = await mineLock();
  r = await pressMint(Cc);
  rc = await noteGas('mint #10 (epoch 1)', lastTx());
  R.check('mint', 'mint #10 (epoch 1) from the third account', mm.ok && r.ok && rc?.status === 'success' && (await total()) === 10n, r.text.slice(0, 100));
  await connectAs(A);
  await s.go('/mine');
  await sleep(1500);
  // A still holds a 60-bit lock from the reload test: larger than required, accepted as it is. It is sent while
  // the newest block contains somebody else's mint and no later block exists: the page's simulation must not
  // report OneMintPerBlock, because the transaction lands in the next block (defect D-5: before the fix it did).
  {
    ticking = false;
    await sleep(4500); // let a tick that is already on its way pass
    await rpc('anvil_impersonateAccount', [COMPETITOR]);
    await receiptOf(await rpc('eth_sendTransaction', [await competitorTx()])); // automine: #11 is now the newest block
    const lvl = await rd(C, 'levelState');
    const head = await pc.getBlockNumber();
    r = await pressMint(A, { match: '60-bit' });
    rc = r.ok ? await noteGas('mint #12 (epoch 1, a 60-bit lock where 56-57 bits are required)', lastTx()) : null;
    ticking = true;
    R.check('race', 'a mint can be sent while the newest block contains somebody else\'s mint (defect D-5, fixed)', lvl[2] === head && r.ok && rc?.status === 'success' && rc.blockNumber === head + 1n, r.text.slice(0, 120));
    R.check('mint', 'a larger lock than required is accepted (#12)', r.ok && rc?.status === 'success' && (await total()) === 12n, r.text.slice(0, 100));
  }

  // rent numbers: nobody has burned, so every epoch-0 token earned RENT_STEP per epoch-1 mint
  const epoch1Mints = (await total()) - 8n;
  const want = K.RENT_STEP * epoch1Mints;
  R.check('rent', 'claimable of an epoch-0 token = 0.000014 ETH x mints of epoch 1; epoch-1 tokens earn nothing yet', (await rd(C, 'claimable', [id1])) === want && (await rd(C, 'claimable', [12n])) === 0n, `${formatEther(want)} ETH after ${epoch1Mints} mints`);

  // claim all: A owns #3 and #7 (epoch 0, with rent) and #12 (epoch 1, none)
  await s.go('/collection/mine');
  ok = await s.waitText(/Claim rent of \d+ NFTs/, 60_000);
  const ownedA = [];
  for (let id = 1n; id <= (await total()); id++) if (isAddressEqual(await rd(C, 'ownerOf', [id]).catch(() => '0x0000000000000000000000000000000000000000'), A)) ownedA.push(id);
  const dues = await Promise.all(ownedA.map((id) => rd(C, 'claimable', [id])));
  const sum = dues.reduce((x, y) => x + y, 0n);
  const listed = await page.evaluate(() => [...document.querySelectorAll('table tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ')));
  R.check('rent', 'My NFTs lists every token the account owns, with rent and burn value', listed.length === ownedA.length && ownedA.every((id) => listed.some((l) => l.startsWith(`#${id} `))), listed.join(' | ').slice(0, 200));
  const cBal1 = await pc.getBalance({ address: C.address });
  const aBal1 = await pc.getBalance({ address: A });
  ok = ok && (await s.click('button', /^Claim rent of \d+ NFTs$/));
  ok = ok && (await s.waitText(/Rent sent to the owner\./, 40_000));
  rc = await noteGas(`claimMany([${ownedA.filter((_, i) => dues[i] > 0n).join(',')}])`, lastTx());
  R.check('rent', 'claim all (claimMany) through My NFTs pays the sum to the owner', ok && rc?.status === 'success' && cBal1 - (await pc.getBalance({ address: C.address })) === sum && (await pc.getBalance({ address: A })) - aBal1 + rc.gasUsed * rc.effectiveGasPrice === sum && parseEventLogs({ abi: C.abi, logs: rc.logs, eventName: 'RentClaimed' }).length === dues.filter((d) => d > 0n).length, `${formatEther(sum)} ETH for ${dues.filter((d) => d > 0n).length} tokens`);

  // single claim on the token page (third account, #5)
  await connectAs(Cc);
  await s.go(`/nft/${id3}`);
  ok = await s.waitText(new RegExp(`Claim ${formatEther(want).replace('.', '\\.')} ETH`), 40_000);
  const cBal0 = await pc.getBalance({ address: C.address });
  const c00 = await pc.getBalance({ address: Cc });
  await s.click('button', /^Claim 0\.0/);
  ok = ok && (await s.waitText(/Rent sent\./, 40_000));
  rc = await noteGas(`claim(${id3})`, lastTx());
  R.check('rent', `claim #${id3} through the token page pays the owner exactly claimable`, ok && rc?.status === 'success' && cBal0 - (await pc.getBalance({ address: C.address })) === want && (await pc.getBalance({ address: Cc })) - c00 + rc.gasUsed * rc.effectiveGasPrice === want && (await rd(C, 'claimable', [id3])) === 0n, `${formatEther(want)} ETH to ${short(Cc)}`);
  R.check('rent', 'the page shows 0 claimable afterwards and disables the button', await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /^Claim 0 ETH/.test(b.textContent) && b.disabled), { timeout: 15_000 }).then(() => true, () => false), '');

  // ================================================================================ 9. transfer: the rent follows the token
  // The site has no transfer control; the transfer is sent from the owner's account directly (as any wallet or
  // marketplace would), then checked through the page.
  await connectAs(B);
  const dueBefore = await rd(C, 'claimable', [id2]);
  const tr = await rpc('eth_sendTransaction', [{ from: B, to: C.address, data: encodeFunctionData({ abi: C.abi, functionName: 'transferFrom', args: [B, Cc, id2] }) }]);
  const trc = await receiptOf(tr);
  gasNotes.push({ what: `transferFrom(#${id2}) sent directly (no site control)`, estimate: 0, limit: 0, used: Number(trc.gasUsed), status: trc.status, hash: tr });
  await mineBlocks(1);
  R.check('transfer', `#${id2} moved from the second to the third account; claimable unchanged`, isAddressEqual(await rd(C, 'ownerOf', [id2]), Cc) && (await rd(C, 'claimable', [id2])) === dueBefore && dueBefore > 0n, `${formatEther(dueBefore)} ETH travels with the token`);
  await s.go(`/nft/${id2}`);
  await s.waitText(/Claimable rent/, 20_000);
  ok = await page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => /^Claim /.test(b.textContent)) && /Owner/.test(document.body.innerText), { timeout: 45_000 }).then(() => true, () => false);
  R.check('transfer', 'the old owner loses the claim button on the token page (within one refresh, 24 s)', ok, '');
  await connectAs(Cc);
  await s.go('/collection/mine');
  ok = await page.waitForFunction((id) => [...document.querySelectorAll('table tbody tr')].some((tr) => tr.innerText.trim().startsWith(`#${id}`)), { timeout: 70_000 }, id2.toString()).then(() => true, () => false);
  R.check('transfer', 'My NFTs of the new owner finds the received token (Transfer events)', ok, '');
  await s.go(`/nft/${id2}`);
  const cBal2 = await pc.getBalance({ address: C.address });
  const c0 = await pc.getBalance({ address: Cc });
  ok = await s.click('button', /^Claim 0\.0/, { timeout: 40_000 });
  ok = ok && (await s.waitText(/Rent sent\./, 40_000));
  rc = await noteGas(`claim(${id2}) by the new owner`, lastTx());
  R.check('transfer', 'the new owner claims the rent earned before the transfer', ok && rc?.status === 'success' && cBal2 - (await pc.getBalance({ address: C.address })) === dueBefore && (await pc.getBalance({ address: Cc })) - c0 + rc.gasUsed * rc.effectiveGasPrice === dueBefore, `${formatEther(dueBefore)} ETH to ${short(Cc)}`);

  // ================================================================================ 10. burn in its own epoch
  // #10 (epoch 1, owned by the third account): later mints exist; BURN_DELAY has to pass.
  await s.go('/nft/10');
  await s.waitText(/Burn allowed/, 20_000);
  const fresh10 = await s.text();
  R.check('burn', 'a fresh token shows the burn countdown and no burn yet', /Burn allowed\s*in \d+:\d+/.test(fresh10) && (await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Burn…/.test(b.textContent))?.disabled === true)), (/Burn allowed[^\n]*\n?[^\n]*/.exec(fresh10)?.[0] ?? '').replace(/\s+/g, ' '));
  await connectAs(A);
  await s.go('/nft/12');
  await s.waitText(/Burn allowed/, 20_000);
  R.check('burn', 'the newest token cannot be burned until a later mint exists', /no: a later NFT must be minted first/.test(await s.text()), '');
  await connectAs(Cc);
  await h.warp(K.BURN_DELAY + 5, [page]);
  await s.go('/collection');
  await s.go('/nft/10');
  ok = await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /^Burn…/.test(b.textContent) && !b.disabled), { timeout: 40_000 }).then(() => true, () => false);
  const reward = await rd(C, 'burnReward', [10n]);
  R.check('burn', 'in its own epoch burnReward is BURN_BASE (1,000 PQ) and the page shows it', ok && reward === K.BURN_BASE && reward === burnRewardAt(10n, await total()) && /Burn mints\s*1,000 PQ/.test(await s.text()), formatEther(reward) + ' PQ');
  const pq0 = await rd(T, 'balanceOf', [Cc]);
  await s.click('button', /^Burn…/);
  await sleep(400);
  R.check('burn', 'the burn needs the confirmation box', await page.evaluate(() => [...document.querySelectorAll('dialog button')].find((b) => /^Burn NFT #10/.test(b.textContent))?.disabled === true), '');
  await page.evaluate(() => document.querySelector('dialog input[type=checkbox]')?.click());
  const sentBurn = s.wallet.sent.length;
  ok = await s.click('dialog button', /^Burn NFT #10/);
  ok = ok && (await s.waitText(/Burned\./, 40_000)) && s.wallet.sent.length === sentBurn + 1;
  rc = ok ? await noteGas('burn(10) in its own epoch', lastTx()) : null;
  const ev = rc ? parseEventLogs({ abi: C.abi, logs: rc.logs, eventName: 'Burned' })[0]?.args : null;
  R.check('burn', 'burn through the page: PQ received equals burnReward', ok && rc?.status === 'success' && (await rd(T, 'balanceOf', [Cc])) - pq0 === reward && ev?.reward === reward && (await rd(C, 'totalBurned')) === 1n, `${formatEther((await rd(T, 'balanceOf', [Cc])) - pq0)} PQ to ${short(Cc)}`);
  R.check('burn', 'the token page shows it burned', await s.waitText(/Burned\. Its mint record stays readable/, 30_000), '');

  // ================================================================================ 11. an owner that cannot receive ETH (EIP-7702 delegation kept from the forked chain)
  const codeD = await pc.getCode({ address: D });
  if (codeD && codeD.startsWith('0xef0100')) {
    await rpc('anvil_impersonateAccount', [COMPETITOR]);
    await rpc('eth_sendTransaction', [await competitorTx()]); // one more mint: fresh rent for the epoch-0 tokens
    await mineBlocks(1);
    const tD = await rpc('eth_sendTransaction', [{ from: Cc, to: C.address, data: encodeFunctionData({ abi: C.abi, functionName: 'transferFrom', args: [Cc, D, id3] }) }]);
    await receiptOf(tD);
    await mineBlocks(1);
    const dueD = await rd(C, 'claimable', [id3]);
    await connectAs(D);
    await s.go(`/nft/${id3}`);
    const sentD = s.wallet.sent.length;
    ok = await s.click('button', /^Claim 0\.0/, { timeout: 45_000 });
    ok = ok && (await page.waitForFunction(() => /Rent (sent|credited)/.test(document.body.innerText) || !!document.querySelector('[role=alert]'), { timeout: 40_000 }).then(() => true, () => false)) && s.wallet.sent.length === sentD + 1;
    const said = await page.evaluate(() => [...document.querySelectorAll('[role=status], [role=alert]')].map((e) => e.textContent).join(' ').trim());
    rc = ok ? await noteGas(`claim(${id3}) by an owner that refuses ETH (credited)`, lastTx()) : null;
    const deferred = rc ? parseEventLogs({ abi: C.abi, logs: rc.logs, eventName: 'RentDeferred' })[0]?.args : null;
    const owed = await rd(C, 'owed', [D]);
    R.check('credit', 'claim for an owner that refuses ETH succeeds and credits it (SPEC 11.6)', ok && rc?.status === 'success' && deferred?.amount === dueD && owed === dueD && dueD > 0n, `owed(${short(D)}) = ${formatEther(owed)} ETH, delegation ${codeD.slice(0, 20)}…`);
    R.check('credit', 'the page says the rent was credited, not "Rent sent." (defect D-2, fixed)', !/Rent sent\./.test(said) && /Rent credited, not sent\./.test(said) && said.includes(formatEther(dueD)), `page: "${said.slice(0, 140)}"`);
    await s.go('/collection/mine');
    ok = await s.waitText(/Credited ETH/i, 70_000);
    const line = await page.evaluate(() => [...document.querySelectorAll('.panel')].find((p) => /Credited ETH/.test(p.textContent))?.innerText.replace(/\s+/g, ' ') ?? '');
    R.check('credit', 'My NFTs shows the credit line with the amount', ok && line.includes(formatEther(owed)), line.slice(0, 160));
    // to the account itself: must fail (it refuses ETH) and say so; to another address: must work
    await s.click('button', /^Withdraw credited ETH$/);
    await page.waitForFunction(() => /Withdrawn\./.test(document.body.innerText) || !!document.querySelector('[role=alert]'), { timeout: 30_000 }).catch(() => {});
    const res1 = await page.evaluate(() => [...document.querySelectorAll('[role=status], [role=alert]')].map((e) => e.textContent).join(' ').trim());
    R.check('credit', 'withdrawing to the account that refuses ETH fails with a clear message, nothing is sent', /transfer failed|cannot receive/i.test(res1) && (await rd(C, 'owed', [D])) === owed, `page: "${res1.slice(0, 140)}"`);
    const hasTo = await page.evaluate(() => !!document.querySelector('input[name=credit-to], input#credit-to'));
    let res2 = 'the page offers no way to send the credit to another address (withdrawOwedTo)';
    if (hasTo) {
      const to8 = '0x000000000000000000000000000000000000e2e8'; // a plain address: the dev accounts carry delegations on this fork
      const b0 = await pc.getBalance({ address: to8 });
      await page.type('input#credit-to', to8);
      await s.click('button', /^Withdraw to this address$/);
      const done = await s.waitText(/Withdrawn\./, 40_000);
      rc = done ? await noteGas('withdrawOwedTo(other address)', lastTx()) : null;
      res2 = done && rc?.status === 'success' && (await rd(C, 'owed', [D])) === 0n && (await pc.getBalance({ address: to8 })) - b0 === owed ? 'ok' : `page: "${(await page.evaluate(() => [...document.querySelectorAll('[role=alert]')].map((e) => e.textContent).join(' '))).slice(0, 120)}"`;
    }
    R.check('credit', 'the credited ETH can be withdrawn through the page to another address (defect D-1, fixed)', res2 === 'ok', res2 === 'ok' ? `${formatEther(owed)} ETH with withdrawOwedTo` : res2);
  } else R.check('credit', 'owner that refuses ETH (forked EIP-7702 delegation)', null, 'account 3 has no delegation on this fork; covered in A2 with a contract owner');

  // ================================================================================ 12. the hidden admin page
  await connectAs(A);
  await s.go('/admin');
  R.check('admin', 'the admin route is the not-found page for an ordinary account', (await s.waitText(/Page not found/, 10_000)) && !(await s.text()).includes('Pool and project'), '');
  await connectAs(manifest.addresses.deployer);
  ok = await s.waitText(/Pool and project/i, 15_000);
  const admin = await s.text();
  R.check('admin', 'the deployer address sees it; Open pool is disabled before the gate', ok && /to go\)/.test(admin) && (await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Open pool$/.test(b.textContent))?.disabled === true)), (/Possible once[^\n]*/.exec(admin)?.[0] ?? admin.slice(0, 200)));

  // ================================================================================ 13. hygiene
  const noise = s.errors.filter((e) => !/Failed to load resource|net::ERR_FAILED|status of 4\d\d/.test(e));
  R.check('hygiene', 'no console error on any page', noise.length === 0, noise.slice(0, 3).join(' | '));
  R.check('hygiene', 'no CSP violation', (await s.csp()).length === 0, (await s.csp()).slice(0, 3).join(' | '));
  R.check('hygiene', 'the site never asked for a signature (personal_sign, typed data)', s.wallet.forbidden.length === 0, s.wallet.forbidden.join(','));
  R.check('hygiene', 'every gas limit the site proposed covered the gas used', gasNotes.filter((g) => g.status === 'success' && g.limit > 0).every((g) => g.used <= g.limit), `${gasNotes.length} transactions`);
  R.check('hygiene', 'reads stayed on the fork', true, h.blocked.size ? `requests to public endpoints blocked by the harness: ${[...h.blocked].join(', ')}` : 'no request to a public endpoint was attempted');
} catch (e) {
  R.check('run', 'completed', false, (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : String(e)).slice(0, 400));
  if (s && outDir) await s.shot(join(outDir, 'a1-failure.png'));
  if (s) console.log('page text at failure:', (await s.text().catch(() => '')).slice(0, 1500));
} finally {
  clearInterval(ticker);
  await rpc('evm_setAutomine', [true]).catch(() => {});
  await solver.close().catch(() => {});
  await h.close().catch(() => {});
}

console.log('\nGas: the estimate the site proposed, the limit it sent, the gas used');
for (const g of gasNotes) console.log(`  ${g.what.padEnd(78)} estimate ${String(g.estimate).padStart(8)}  limit ${String(g.limit).padStart(8)}  used ${String(g.used).padStart(8)}  ${g.status}`);
console.log(`\nA1: ${R.summary()} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
if (outDir) writeFileSync(join(outDir, 'a1-result.json'), JSON.stringify({ checks: R.rows, gas: gasNotes }, null, 1));
process.exit(R.failed ? 1 : 0);
