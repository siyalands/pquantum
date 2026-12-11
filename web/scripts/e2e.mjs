#!/usr/bin/env node
// Browser checks against a running production build (scripts/serve-dist.mjs, with the vercel.json headers), in the
// installed Google Chrome via puppeteer-core with a throwaway profile.
//
//   node scripts/e2e.mjs [base=http://127.0.0.1:4173/] [suite,...]
//
// Suites:
//   wallet    connect / account switch / wrong network + switch / reconnect on reload / disconnect, with a scripted
//             EIP-1193 + EIP-6963 test provider ("PQ Test Wallet") injected before the page loads. It is not a
//             wallet extension: reads go to a public RPC from Node, eth_sendTransaction is recorded and then
//             refused with 4001, so nothing is ever sent. The account is a public address (TEST_ACCOUNT env var,
//             default: the deployer address in the Sepolia manifest).
//   failover  every page with the first RPC endpoint failing, then the first two, then HTTP 429, then a hung
//             connection (request interception). Each page must show chain data with no console error.
//   interact  Event Timing (INP-style) and long tasks while clicking through every page and scrolling the gallery,
//             desktop and a 4x CPU-throttled mobile profile.
//   mine      solves a real lock in the page at the current level for the test account (WASM, default threads),
//             measures fps and long tasks while navigating and scrolling during the solve, then presses Mint: the
//             site simulates the mint (eth_call) and the provider records and refuses the transaction; the recorded
//             transaction is then simulated again from Node against the Sepolia collection.
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const suites = (process.argv[3] || 'wallet,failover,interact').split(',');
const manifest = JSON.parse(readFileSync(new URL('../src/generated/deployments/11155111.json', import.meta.url), 'utf8'));
const endpoints = JSON.parse(readFileSync(new URL('../src/config/rpc-endpoints.json', import.meta.url), 'utf8')).chains;
const ACCOUNT = (process.env.TEST_ACCOUNT || manifest.addresses.deployer || '').toLowerCase();
const OTHER = '0x000000000000000000000000000000000000dead';
const NODE_RPC = { 11155111: 'https://ethereum-sepolia-rpc.publicnode.com', 1: 'https://ethereum-rpc.publicnode.com' };
const PAGES = ['/', '/mine', '/collection', '/collection/mine', '/nft/1', '/token', '/docs'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = {};
let failed = 0;
const log = (...a) => process.env.E2E_VERBOSE && console.error(new Date().toISOString().slice(11, 19), ...a);
const check = (suite, name, ok, detail = '') => {
  log(suite, name, ok ? 'PASS' : 'FAIL');
  (results[suite] ??= []).push({ check: name, ok: ok ? 'PASS' : 'FAIL', detail: String(detail).slice(0, 140) });
  if (!ok) failed++;
};

if (!/^0x[0-9a-f]{40}$/.test(ACCOUNT)) throw new Error('no test account');
// a hung step must not hang the run
setTimeout(() => { console.error('e2e: global timeout'); process.exit(2); }, Number(process.env.E2E_TIMEOUT_MS ?? 30 * 60_000)).unref();
const browser = await puppeteer.launch({
  protocolTimeout: 60_000,
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-first-run', '--enable-unsafe-webgpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});

async function nodeRpc(chainId, method, params) {
  const r = await fetch(NODE_RPC[chainId], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
  return j.result;
}

/** A page with error/CSP/long-task collectors and (optionally) the test wallet. */
async function newPage({ wallet = false, viewport = { width: 1440, height: 900 }, ctx } = {}) {
  const context = ctx ?? (await browser.createBrowserContext());
  const page = await context.newPage();
  await page.setViewport(viewport);
  const errors = [];
  const sent = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message).slice(0, 300)));
  await page.evaluateOnNewDocument(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    window.__long = [];
    window.__events = [];
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push({ t: Math.round(e.startTime), d: Math.round(e.duration) }))).observe({ type: 'longtask', buffered: true }); } catch {}
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => e.interactionId && window.__events.push({ name: e.name, d: Math.round(e.duration), id: e.interactionId }))).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch {}
  });
  if (wallet) {
    await page.exposeFunction('__pqNodeRpc', (chainId, method, params) => nodeRpc(chainId, method, params).then((result) => ({ result }), (e) => ({ error: { code: e.code ?? -32603, message: e.message, data: e.data } })));
    await page.exposeFunction('__pqSent', (tx) => { sent.push(tx); });
    await page.evaluateOnNewDocument((account) => {
      const listeners = {};
      const state = JSON.parse(sessionStorage.getItem('pq.testwallet') || 'null') ?? { account, chainId: 11155111, authorized: false };
      const save = () => sessionStorage.setItem('pq.testwallet', JSON.stringify(state));
      const emit = (ev, arg) => (listeners[ev] || []).slice().forEach((f) => f(arg));
      const hex = (n) => '0x' + n.toString(16);
      const err = (code, message) => Object.assign(new Error(message), { code });
      const provider = {
        isPQTest: true,
        on(ev, f) { (listeners[ev] ||= []).push(f); return provider; },
        removeListener(ev, f) { listeners[ev] = (listeners[ev] || []).filter((x) => x !== f); return provider; },
        async request({ method, params }) {
          switch (method) {
            case 'eth_chainId': return hex(state.chainId);
            case 'net_version': return String(state.chainId);
            case 'eth_accounts': return state.authorized ? [state.account] : [];
            case 'eth_requestAccounts': state.authorized = true; save(); emit('connect', { chainId: hex(state.chainId) }); emit('accountsChanged', [state.account]); return [state.account];
            case 'wallet_requestPermissions': state.authorized = true; save(); return [{ parentCapability: 'eth_accounts' }];
            case 'wallet_getPermissions': return state.authorized ? [{ parentCapability: 'eth_accounts' }] : [];
            case 'wallet_revokePermissions': state.authorized = false; save(); emit('accountsChanged', []); return null;
            case 'wallet_switchEthereumChain': {
              const id = Number(params[0].chainId);
              if (![1, 11155111].includes(id)) throw err(4902, 'Unrecognized chain');
              state.chainId = id; save(); emit('chainChanged', hex(id)); return null;
            }
            case 'eth_sendTransaction': await window.__pqSent({ ...params[0], chainId: state.chainId, previewOnScreen: !!document.querySelector('.tx-preview'), previewText: document.querySelector('.tx-preview')?.textContent?.slice(0, 400) }); throw err(4001, 'User rejected the request (test wallet never sends).');
            case 'personal_sign': case 'eth_sign': case 'eth_signTypedData_v4': await window.__pqSent({ forbidden: method }); throw err(4001, 'refused');
            default: {
              const r = await window.__pqNodeRpc(state.chainId, method, params ?? []);
              if (r.error) throw Object.assign(err(r.error.code, r.error.message), { data: r.error.data });
              return r.result;
            }
          }
        },
      };
      window.__wallet = {
        setAccount(a) { state.account = a; save(); emit('accountsChanged', [a]); },
        setChain(id) { state.chainId = id; save(); emit('chainChanged', hex(id)); },
        state,
      };
      const info = { uuid: '0f1e2d3c-4b5a-4968-8776-655443322110', name: 'PQ Test Wallet', icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiLz4=', rdns: 'xyz.pquantum.testwallet' };
      const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
      window.addEventListener('eip6963:requestProvider', announce);
      announce();
    }, ACCOUNT);
  }
  const collect = async () => page.evaluate(() => ({ csp: window.__csp, long: window.__long, events: window.__events }));
  return { page, context, errors, sent, collect };
}

const go = async (page, path) => {
  await page.evaluate((p) => { location.hash = p; }, path);
};
const text = (page) => page.evaluate(() => document.body.innerText);
async function waitText(page, re, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const t = await text(page);
    if (re.test(t)) return Date.now() - t0;
    if (Date.now() - t0 > ms) return -1;
    await sleep(100);
  }
}
async function clickText(page, selector, re) {
  const handles = await page.$$(selector);
  for (const h of handles) {
    const t = await h.evaluate((el) => el.textContent || '');
    const visible = await h.evaluate((el) => !!(el.offsetWidth || el.offsetHeight));
    if (visible && re.test(t)) { await h.click(); return true; }
  }
  return false;
}
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const headerHas = (page, s) => page.evaluate((x) => (document.querySelector('header')?.textContent || '').toLowerCase().includes(x.toLowerCase()), s);

// ------------------------------------------------------------------------------------------------ wallet
async function walletSuite() {
  const S = 'wallet';
  const { page, errors, collect } = await newPage({ wallet: true });
  await page.goto(base + '#/mine', { waitUntil: 'load' });
  await page.waitForFunction(() => [...document.querySelectorAll('header button')].some((b) => /Connect wallet/.test(b.textContent) && !b.disabled), { timeout: 20000 });
  await clickText(page, 'header button', /Connect wallet/);
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /PQ Test Wallet/.test(b.textContent)), { timeout: 5000 });
  await clickText(page, 'button', /PQ Test Wallet/);
  let ok = await page.waitForFunction((a) => (document.querySelector('header')?.textContent || '').toLowerCase().includes(a), { timeout: 10000 }, ACCOUNT.slice(0, 6)).then(() => true, () => false);
  check(S, 'connect via EIP-6963 announcement', ok && (await headerHas(page, short(ACCOUNT).slice(-4))));

  await page.evaluate((a) => window.__wallet.setAccount(a), OTHER);
  ok = await page.waitForFunction(() => (document.querySelector('header')?.textContent || '').includes('dEaD') || (document.querySelector('header')?.textContent || '').toLowerCase().includes('dead'), { timeout: 5000 }).then(() => true, () => false);
  check(S, 'account switch updates the page', ok);
  // the admin route: not-found for another address, the admin view for the deployer (the test account)
  await go(page, '/admin');
  ok = (await waitText(page, /Page not found/, 5000)) >= 0 && !(await text(page)).includes('Pool and project');
  check(S, 'admin route is not-found for another address', ok);
  await page.evaluate((a) => window.__wallet.setAccount(a), ACCOUNT);
  ok = (await waitText(page, /Pool and project/, 10000)) >= 0;
  check(S, 'admin route shows the admin view for the deployer', ok);
  await go(page, '/mine');
  await sleep(500);

  await page.evaluate(() => window.__wallet.setChain(1));
  ok = await page.waitForFunction(() => !!document.querySelector('.banner.floating') && /Switch to/i.test(document.querySelector('.banner.floating').textContent), { timeout: 5000 }).then(() => true, () => false);
  check(S, 'wrong network shows the switch banner', ok);
  await clickText(page, '.banner.floating button', /Switch/);
  ok = await page.waitForFunction(() => !document.querySelector('.banner.floating') || !/Switch to/.test(document.querySelector('.banner.floating').textContent), { timeout: 8000 }).then(() => true, () => false);
  check(S, 'switch network request clears the banner', ok && (await page.evaluate(() => window.__wallet.state.chainId)) === 11155111);

  await page.reload({ waitUntil: 'load' });
  ok = await page.waitForFunction((a) => (document.querySelector('header')?.textContent || '').toLowerCase().includes(a), { timeout: 15000 }, ACCOUNT.slice(0, 6)).then(() => true, () => false);
  check(S, 'reconnects on reload', ok);

  await page.evaluate(() => { const b = [...document.querySelectorAll('header button')].find((x) => /0x/i.test(x.textContent)); b?.click(); });
  await sleep(300);
  await clickText(page, 'button', /^Disconnect$/);
  ok = await page.waitForFunction(() => [...document.querySelectorAll('header button')].some((b) => /Connect wallet/.test(b.textContent)), { timeout: 5000 }).then(() => true, () => false);
  check(S, 'disconnect', ok);
  await page.reload({ waitUntil: 'load' });
  await sleep(3000);
  check(S, 'stays disconnected after reload', !(await headerHas(page, ACCOUNT.slice(0, 6))));
  await go(page, '/admin');
  check(S, 'admin route is not-found with no wallet', (await waitText(page, /Page not found/, 5000)) >= 0 && !(await text(page)).includes('Pool and project'));
  const adminChunks = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\/Admin-[\w-]+\.js/.test(n)));
  check(S, 'admin chunk not fetched for a visitor without the deployer wallet', adminChunks.length === 0, adminChunks.join(' '));
  const { csp } = await collect();
  check(S, 'no CSP violations', csp.length === 0, csp.join(' | '));
  check(S, 'no console errors', errors.length === 0, errors.join(' | '));
  await page.browserContext().close();
}

// ------------------------------------------------------------------------------------------------ failover
const sepoliaUrls = endpoints['11155111'].map((e) => e.url);
async function pageShowsData(page, path) {
  await go(page, path);
  const checks = {
    '/': /Required now|bits/,
    '/mine': /bits/,
    '/collection': /minted,/,
    '/collection/mine': /Connect a wallet/,
    '/nft/1': /Owner|owner|does not exist yet/,
    '/token': /PQ|Supply|supply/,
    '/docs': /Collection|0x[0-9a-fA-F]{6}/,
  };
  const t = await waitText(page, new RegExp(`at block \\d`), 25000);
  const t2 = await waitText(page, checks[path], 25000);
  const body = await text(page);
  const bad = /Cannot read|did not answer|No RPC endpoint answered/.test(body);
  return { ms: Math.max(t, t2), ok: t >= 0 && t2 >= 0 && !bad };
}
async function failoverSuite() {
  const S = 'failover';
  const scenarios = [
    ['first endpoint down', (u) => (u.startsWith(sepoliaUrls[0]) ? 'abort' : null)],
    ['first two endpoints down', (u) => (u.startsWith(sepoliaUrls[0]) || u.startsWith(sepoliaUrls[1]) ? 'abort' : null)],
    ['first endpoint HTTP 429', (u) => (u.startsWith(sepoliaUrls[0]) ? '429' : null)],
    ['first endpoint hangs', (u) => (u.startsWith(sepoliaUrls[0]) ? 'hang' : null)],
    ['first endpoint wrong chain', (u) => (u.startsWith(sepoliaUrls[0]) ? 'wrongchain' : null)],
  ];
  for (const [name, rule] of scenarios) {
    const { page, errors, collect } = await newPage();
    await page.setRequestInterception(true);
    let hits = 0;
    page.on('request', (r) => {
      if (r.isInterceptResolutionHandled()) return;
      const act = r.method() === 'POST' ? rule(r.url()) : null;
      if (!act) return r.continue();
      hits++;
      if (act === 'abort') return r.abort('connectionrefused');
      if (act === '429') return r.respond({ status: 429, headers: { 'access-control-allow-origin': '*', 'retry-after': '30' }, contentType: 'application/json', body: '{"error":"rate limited"}' });
      if (act === 'wrongchain') return r.respond({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(r.postData()).id, result: '0x1' }) });
      // hang: never answer
    });
    await page.goto(base + '#/', { waitUntil: 'load' });
    const times = [];
    let allOk = true;
    for (const p of PAGES) {
      const r = await pageShowsData(page, p);
      times.push(`${p} ${r.ms} ms`);
      allOk &&= r.ok;
    }
    await sleep(13000); // one refresh cycle after the failure
    const still = await pageShowsData(page, '/');
    const { csp } = await collect();
    const errs = errors.filter((e) => !/ERR_CONNECTION_REFUSED|status of 429|Failed to load resource/.test(e));
    check(S, `${name}: every page loads and keeps updating`, allOk && still.ok && hits > 0, `${hits} broken requests; ${times.join(', ')}`);
    check(S, `${name}: no console errors / CSP`, errs.length === 0 && csp.length === 0, [...errs, ...csp].join(' | '));
    await page.browserContext().close();
  }
}

// ------------------------------------------------------------------------------------------------ interact
async function interactSuite() {
  const S = 'interact';
  for (const [profile, viewport, cpu] of [['desktop', { width: 1440, height: 900 }, 1], ['mobile 4x CPU', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, 4]]) {
    const { page, errors, collect } = await newPage({ viewport });
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    await page.goto(base + '#/', { waitUntil: 'load' });
    await waitText(page, /at block \d/, 20000);
    await sleep(2500);
    const perPage = {};
    const via = {};
    const order = ['/mine', '/collection', '/token', '/docs', '/', '/collection', '/nft/1', '/'];
    for (const p of order) {
      log('interact', profile, p);
      const before = (await collect()).events.length;
      // click the visible link to the page (header nav on desktop; open the menu first on mobile)
      // trusted input (CDP), so Event Timing records it like a real tap
      let clicked = false;
      for (const h of await page.$$(`a[href="#${p}"]`)) {
        if (await h.evaluate((x) => x.offsetWidth > 0 && x.getBoundingClientRect().top >= 0 && x.getBoundingClientRect().bottom <= innerHeight)) {
          clicked = await h.click().then(() => true, () => false);
          if (clicked) break;
        }
      }
      if (!clicked) {
        const menu = await page.$('header button[aria-expanded]');
        if (menu) {
          await menu.click().catch(() => {});
          await sleep(200);
          for (const h of await page.$$(`a[href="#${p}"]`)) if (await h.evaluate((x) => x.offsetWidth > 0)) { clicked = await h.click().then(() => true, () => false); if (clicked) break; }
        }
      }
      if (!clicked) await go(page, p);
      via[p] = clicked ? 'click' : 'hash';
      await sleep(1500);
      const ev = (await collect()).events.slice(before);
      perPage[p] = Math.max(perPage[p] ?? 0, ...ev.map((e) => e.d), 0);
    }
    // gallery scroll
    await go(page, '/collection');
    await sleep(1500);
    await page.evaluate(() => {
      let frames = 0;
      let worst = 0;
      let last = performance.now();
      let run = true;
      const loop = (t) => { frames++; worst = Math.max(worst, t - last); last = t; if (run) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      const t0 = performance.now();
      window.__stopFps = () => { run = false; return { fps: Math.round((frames * 1000) / (performance.now() - t0)), worstFrame: Math.round(worst) }; };
    });
    await page.mouse.move(viewport.width / 2, viewport.height / 2);
    for (let i = 0; i < 60; i++) { await page.mouse.wheel({ deltaY: 160 }); await sleep(33); }
    for (let i = 0; i < 30; i++) { await page.mouse.wheel({ deltaY: -320 }); await sleep(33); }
    const fps = await page.evaluate(() => window.__stopFps());
    const { long, csp } = await collect();
    const worstLong = Math.max(0, ...long.map((l) => l.d));
    const inp = Math.max(...Object.values(perPage));
    check(S, `${profile}: interaction latency (max per page)`, inp < 100 * cpu, JSON.stringify(perPage));
    check(S, `${profile}: gallery scroll`, fps.fps >= 50 / cpu, JSON.stringify(fps));
    check(S, `${profile}: long tasks`, cpu > 1 || worstLong <= 50, `${long.length} long tasks, worst ${worstLong} ms`);
    check(S, `${profile}: no console errors / CSP`, errors.length === 0 && csp.length === 0, [...errors, ...csp].join(' | '));
    results[`${S}-raw-${profile}`] = { perPage, via, fps, long: long.map((l) => l.d) };
    await page.browserContext().close();
  }
}

// ------------------------------------------------------------------------------------------------ mine
async function mineSuite() {
  const S = 'mine';
  const { page, errors, sent, collect } = await newPage({ wallet: true });
  await page.goto(base + '#/mine', { waitUntil: 'load' });
  await page.waitForFunction(() => [...document.querySelectorAll('header button')].some((b) => /Connect wallet/.test(b.textContent) && !b.disabled), { timeout: 20000 });
  await clickText(page, 'header button', /Connect wallet/);
  await sleep(300);
  await clickText(page, 'button', /PQ Test Wallet/);
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /Mine a \d+-bit lock/.test(b.textContent) && !b.disabled), { timeout: 30000 });
  // pick the requested level (default 57 bits; the coordinator asked for a 56-58-bit solve) if the page offers it
  const want = Number(process.env.MINE_BITS ?? 57);
  const radio = await page.$(`input[name=level][value="${want}"]`);
  if (radio) { await radio.click(); await sleep(300); }
  const label = await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Mine a \d+-bit lock/.test(b.textContent)).textContent);
  const threads = await page.evaluate(() => (document.querySelector('label[for=threads]')?.textContent || ''));
  await clickText(page, 'button', /Mine a \d+-bit lock/);
  const t0 = Date.now();
  // While it runs: fps sampler + navigation + gallery scrolling
  await page.evaluate(() => {
    window.__fps = [];
    let frames = 0;
    let last = performance.now();
    window.__worstFrame = 0;
    const loop = (t) => { frames++; window.__worstFrame = Math.max(window.__worstFrame, t - last); last = t; requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    setInterval(() => { window.__fps.push(frames); frames = 0; }, 1000);
  });
  const longBefore = (await collect()).long.length;
  const eventsBefore = (await collect()).events.length;
  let solved = false;
  let laps = 0;
  while (Date.now() - t0 < 20 * 60_000) {
    for (const p of ['/collection', '/token', '/mine']) {
      await page.evaluate((p) => { const a = [...document.querySelectorAll(`a[href="#${p}"]`)].find((x) => x.offsetWidth > 0); if (a) a.click(); else location.hash = p; }, p);
      await sleep(800);
      if (p === '/collection') await page.evaluate(async () => { for (let i = 0; i < 20; i++) { scrollBy(0, 150); await new Promise((r) => setTimeout(r, 30)); } scrollTo(0, 0); });
    }
    laps++;
    if (await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => /^Mint for/.test(b.textContent)))) { solved = true; break; }
    await sleep(2000);
  }
  const solveS = Math.round((Date.now() - t0) / 1000);
  const { long, events } = await collect();
  const fps = await page.evaluate(() => window.__fps.slice(1));
  const worstFrame = await page.evaluate(() => Math.round(window.__worstFrame));
  const longDuring = long.slice(longBefore).map((l) => l.d);
  const ev = events.slice(eventsBefore).map((e) => e.d);
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
  results['mine-raw'] = { label, threads, solveS, laps, fpsMedian: med(fps), fpsMin: Math.min(...fps), worstFrame, longTasks: longDuring, worstInteraction: Math.max(0, ...ev) };
  check(S, `solve ${label.replace('Mine a ', '')} in the page`, solved, `${solveS} s, ${threads}`);
  check(S, 'fps while mining + navigating', med(fps) >= 50, `median ${med(fps)} fps, min ${Math.min(...fps)}, worst frame ${worstFrame} ms`);
  check(S, 'interactions while mining', Math.max(0, ...ev) < 100, `worst ${Math.max(0, ...ev)} ms over ${ev.length} events`);
  check(S, 'long tasks while mining', Math.max(0, ...longDuring) <= 50, `${longDuring.length} long tasks: ${longDuring.join(',')}`);
  if (solved) {
    await clickText(page, 'button', /^Mint for/);
    // the preview must be on screen at the moment the wallet is asked (recorded by the test provider)
    const t1 = Date.now();
    while (!sent.length && Date.now() - t1 < 60000) await sleep(200);
    check(S, 'transaction preview on screen when the wallet is asked', !!sent[0]?.previewOnScreen, sent[0]?.previewText ?? '');
    const tx = sent[0];
    // a solved lock that is larger than required is still valid; it stays on this device (test profile is thrown away)
    check(S, 'site simulated the mint and asked the wallet', !!tx && !tx.forbidden && tx.to?.toLowerCase() === manifest.addresses.collection.toLowerCase(), tx ? `to ${tx.to}, value ${tx.value}, gas ${tx.gas}, chain ${tx.chainId}` : 'no request: ' + (await page.evaluate(() => [...document.querySelectorAll('[role=alert], .status-line, .tx-status')].map((e) => e.textContent).join(' | '))));
    if (tx) {
      try {
        const r = await nodeRpc(11155111, 'eth_call', [{ from: tx.from, to: tx.to, data: tx.data, value: tx.value, gas: tx.gas }, 'latest']);
        check(S, 'recorded mint passes eth_call against the Sepolia collection', true, `returns ${r}`);
      } catch (e) {
        check(S, 'recorded mint passes eth_call against the Sepolia collection', false, e.message);
      }
    }
  }
  check(S, 'no console errors', errors.filter((e) => !/User rejected|never sends/.test(e)).length === 0, errors.join(' | '));
  await page.browserContext().close();
}

for (const s of suites) {
  try {
    await { wallet: walletSuite, failover: failoverSuite, interact: interactSuite, mine: mineSuite }[s]();
  } catch (e) {
    check(s, 'suite crashed', false, e.stack);
  }
}
await browser.close();
for (const [k, v] of Object.entries(results)) {
  console.log(`\n== ${k}`);
  if (Array.isArray(v)) console.table(v);
  else console.log(JSON.stringify(v));
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
