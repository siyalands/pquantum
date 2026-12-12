// Browser harness of the end-to-end runs (a1_lifecycle.mjs, a2_gate.mjs): the built site in the installed Google
// Chrome (puppeteer-core, headless, throwaway profile) with
//
//   * an injected EIP-1193 wallet, announced through EIP-6963 as "PQ Test Wallet", whose accounts are anvil's
//     published dev accounts. eth_sendTransaction is forwarded to the local anvil fork (which holds those keys);
//     the harness can make the wallet refuse a request, delay it, or run a hook between "the site handed the
//     transaction to the wallet" and "the node received it" (to race another transaction against it);
//   * request interception: the https alias the site was built with (VITE_RPC_URLS_<chainId>) is answered by the
//     fork; the public RPC endpoints that remain in the bundle as failover are blocked. Nothing in the browser can
//     reach a public network;
//   * a page clock that follows the fork when the fork's time is moved (evm_increaseTime).
//
// Only anvil's dev keys exist here, and they never leave anvil. No .env file is read.
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const DEV = [
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  '0x90F79bf6EB2c4f870365E785982E1f101E93b906', '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65', '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
  '0x976EA74026E726554dB657fA54763abd0C3a0aa9', '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955', '0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f',
  '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720',
];

export function makeRpc(url) {
  let id = 0;
  return async function rpc(method, params = []) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(`${method}: ${j.error.message}`), { code: j.error.code, data: j.error.data });
    return j.result;
  };
}

/** Results table shared by the runs. */
export class Checks {
  constructor() { this.rows = []; this.failed = 0; }
  check(group, name, ok, detail = '') {
    const res = ok === null ? 'SKIP' : ok ? 'PASS' : 'FAIL';
    this.rows.push({ group, name, res, detail: String(detail) });
    if (ok === false) this.failed++;
    console.log(`${new Date().toISOString().slice(11, 19)} ${res} [${group}] ${name}${detail ? ' :: ' + String(detail).slice(0, 220) : ''}`);
    return ok;
  }
  summary() { return `${this.rows.filter((r) => r.res === 'PASS').length} passed, ${this.failed} failed, ${this.rows.filter((r) => r.res === 'SKIP').length} skipped`; }
}

/**
 * opts: { base, forkRpc, alias (https origin the site was built with), chainId, publicRpcOrigins: string[], chrome? }
 */
export async function launch(opts) {
  const rpc = makeRpc(opts.forkRpc);
  const browser = await puppeteer.launch({
    protocolTimeout: 180_000,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    args: ['--no-first-run', '--enable-unsafe-webgpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  const txLog = []; // every transaction the site handed to the wallet
  const blocked = new Set();
  const rpcErrors = [];
  let clockOffsetMs = 0;

  /** Moves the fork's time forward and the clock of every open page with it. */
  async function warp(seconds, pages = []) {
    await rpc('evm_increaseTime', [seconds]);
    await rpc('anvil_mine', [1]);
    const head = await rpc('eth_getBlockByNumber', ['latest', false]);
    clockOffsetMs = Number(head.timestamp) * 1000 - Date.now();
    for (const p of pages) await p.evaluate((ms) => window.__setClockOffset?.(ms), clockOffsetMs).catch(() => {});
    return Number(head.timestamp);
  }
  async function syncClock(pages = []) {
    // a fresh block first: the newest block of an idle node is older than the node's clock
    await rpc('anvil_mine', [1]);
    const head = await rpc('eth_getBlockByNumber', ['latest', false]);
    const off = Number(head.timestamp) * 1000 - Date.now();
    clockOffsetMs = Math.abs(off) < 15_000 ? 0 : off;
    for (const p of pages) await p.evaluate((ms) => window.__setClockOffset?.(ms), clockOffsetMs).catch(() => {});
  }

  async function newSession({ account = DEV[0], viewport = { width: 1440, height: 1000 }, context } = {}) {
    const ctx = context ?? (await browser.createBrowserContext());
    const page = await ctx.newPage();
    await page.setViewport(viewport);
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 400)); });
    page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message).slice(0, 400)));
    page.on('dialog', (d) => d.accept().catch(() => {}));

    // wallet behaviour, set from the test
    const wallet = {
      rejectNext: false, // refuse the next eth_sendTransaction with 4001
      beforeSend: null, // async (tx) => void, runs after the site handed the tx over and before the node gets it
      sent: [],
      forbidden: [],
    };

    // ---- network: alias -> fork, public endpoints blocked
    await page.setRequestInterception(true);
    page.on('request', async (req) => {
      try {
        const u = new URL(req.url());
        if (u.origin === opts.alias) {
          const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
          if (req.method() === 'OPTIONS') return void (await req.respond({ status: 204, headers: cors }));
          const r = await fetch(opts.forkRpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: req.postData() ?? '' });
          const body = await r.text();
          // JSON-RPC errors the fork answered to the page (reverts of simulations included), for diagnosis
          if (body.includes('"error"')) { rpcErrors.push({ at: Date.now(), request: (req.postData() ?? '').slice(0, 300), response: body.slice(0, 400) }); if (rpcErrors.length > 200) rpcErrors.shift(); }
          return void (await req.respond({ status: r.status, headers: { ...cors, 'content-type': 'application/json' }, body }));
        }
        if (opts.publicRpcOrigins.includes(u.origin)) { blocked.add(u.origin); return void (await req.abort('failed')); }
        await req.continue();
      } catch { /* the page went away */ }
    });

    // ---- wallet backend (Node side)
    await page.exposeFunction('__pqWalletRpc', async (chainId, method, params) => {
      try {
        if (chainId !== opts.chainId) return { error: { code: -32603, message: `test wallet: chain ${chainId} has no node` } };
        return { result: await rpc(method, params ?? []) };
      } catch (e) { return { error: { code: e.code ?? -32603, message: e.message, data: e.data } }; }
    });
    await page.exposeFunction('__pqWalletSend', async (tx, meta) => {
      const rec = { ...tx, ...meta, at: Date.now() };
      wallet.sent.push(rec);
      txLog.push(rec);
      if (meta.chainId !== opts.chainId) { rec.outcome = 'wrong chain'; return { error: { code: -32603, message: 'test wallet: wrong chain' } }; }
      if (wallet.rejectNext) { wallet.rejectNext = false; rec.outcome = 'rejected'; return { error: { code: 4001, message: 'User rejected the request.' } }; }
      try {
        if (wallet.beforeSend) { const f = wallet.beforeSend; wallet.beforeSend = null; await f(rec); }
        if (!DEV.some((a) => a.toLowerCase() === String(tx.from).toLowerCase())) await rpc('anvil_impersonateAccount', [tx.from]);
        const hash = await rpc('eth_sendTransaction', [tx]);
        rec.hash = hash; rec.outcome = 'sent';
        if (wallet.afterSend) { const f = wallet.afterSend; wallet.afterSend = null; await f(rec); }
        return { result: hash };
      } catch (e) { rec.outcome = 'node error: ' + e.message; return { error: { code: e.code ?? -32603, message: e.message, data: e.data } }; }
    });
    await page.exposeFunction('__pqWalletForbidden', (method) => { wallet.forbidden.push(method); });

    // ---- page side: clock, CSP collector, EIP-1193 provider, EIP-6963 announcement
    await page.evaluateOnNewDocument((account, chainId, offset) => {
      // clock that can be shifted to the fork's time
      const RealDate = Date;
      let off = Number(sessionStorage.getItem('pq.e2e.clock') ?? offset);
      class ShiftedDate extends RealDate {
        constructor(...a) { if (a.length === 0) super(RealDate.now() + off); else super(...a); }
        static now() { return RealDate.now() + off; }
      }
      window.Date = ShiftedDate;
      window.__setClockOffset = (ms) => { off = ms; sessionStorage.setItem('pq.e2e.clock', String(ms)); };

      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));

      const listeners = {};
      const state = JSON.parse(sessionStorage.getItem('pq.testwallet') || 'null') ?? { account, chainId, authorized: false };
      const save = () => sessionStorage.setItem('pq.testwallet', JSON.stringify(state));
      const emit = (ev, arg) => (listeners[ev] || []).slice().forEach((f) => f(arg));
      const hex = (n) => '0x' + n.toString(16);
      const err = (code, message, data) => Object.assign(new Error(message), { code, data });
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
              if (state.refuseSwitch) throw err(4001, 'User rejected the request.');
              if (![1, chainId].includes(id)) throw err(4902, 'Unrecognized chain');
              state.chainId = id; save(); emit('chainChanged', hex(id)); return null;
            }
            case 'eth_sendTransaction': {
              const pv = document.querySelector('.tx-preview');
              const r = await window.__pqWalletSend(params[0], { chainId: state.chainId, account: state.account, previewOnScreen: !!pv, previewText: pv?.textContent?.slice(0, 600) ?? '', statusText: [...document.querySelectorAll('.status-line, [role=status]')].map((e) => e.textContent).join(' | ').slice(0, 600) });
              if (r.error) throw err(r.error.code, r.error.message, r.error.data);
              return r.result;
            }
            case 'personal_sign': case 'eth_sign': case 'eth_signTypedData_v4': case 'eth_signTypedData': await window.__pqWalletForbidden(method); throw err(4001, 'refused');
            default: {
              const r = await window.__pqWalletRpc(state.chainId, method, params ?? []);
              if (r.error) throw err(r.error.code, r.error.message, r.error.data);
              return r.result;
            }
          }
        },
      };
      window.__wallet = {
        setAccount(a) { state.account = a; save(); emit('accountsChanged', state.authorized ? [a] : []); },
        setChain(id) { state.chainId = id; save(); emit('chainChanged', hex(id)); },
        refuseSwitch(v) { state.refuseSwitch = v; save(); },
        state,
      };
      const info = { uuid: '0f1e2d3c-4b5a-4968-8776-655443322110', name: 'PQ Test Wallet', icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiLz4=', rdns: 'xyz.pquantum.testwallet' };
      const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
      window.addEventListener('eip6963:requestProvider', announce);
      announce();
    }, account, opts.chainId, clockOffsetMs);

    // ---- helpers
    const text = () => page.evaluate(() => document.body.innerText);
    const go = async (path) => { await page.evaluate((p) => { location.hash = p; }, path); await sleep(150); };
    async function waitText(re, ms = 20_000) {
      const t0 = Date.now();
      for (;;) {
        let t = '';
        try { t = await text(); } catch { /* navigation */ }
        if (re.test(t)) return true;
        if (Date.now() - t0 > ms) return false;
        await sleep(150);
      }
    }
    /** Clicks the first visible, enabled element matching selector whose text matches. */
    async function click(selector, re, { timeout = 15_000, within } = {}) {
      const t0 = Date.now();
      for (;;) {
        const ok = await page.evaluate((sel, src, flags, scope) => {
          const root = scope ? document.querySelector(scope) : document;
          if (!root) return false;
          const rx = new RegExp(src, flags);
          for (const el of root.querySelectorAll(sel)) {
            if (!(el.offsetWidth || el.offsetHeight) || el.disabled) continue;
            if (rx.test(el.textContent || '')) { el.scrollIntoView({ block: 'center' }); el.click(); return true; }
          }
          return false;
        }, selector, re.source, re.flags, within ?? null);
        if (ok) return true;
        if (Date.now() - t0 > timeout) return false;
        await sleep(150);
      }
    }
    const header = () => page.evaluate(() => document.querySelector('header')?.textContent || '');
    async function connect() {
      await page.waitForFunction(() => [...document.querySelectorAll('header button')].some((b) => /Connect wallet/.test(b.textContent) && !b.disabled), { timeout: 30_000 });
      await click('header button', /Connect wallet/);
      await click('button', /PQ Test Wallet/);
      const a = await page.evaluate(() => window.__wallet.state.account);
      return page.waitForFunction((x) => (document.querySelector('header')?.textContent || '').toLowerCase().includes(x), { timeout: 15_000 }, a.slice(0, 6).toLowerCase()).then(() => true, () => false);
    }
    const setAccount = (a) => page.evaluate((x) => window.__wallet.setAccount(x), a);
    const setChain = (id) => page.evaluate((x) => window.__wallet.setChain(x), id);
    const open = async (path = '/') => { await page.goto(opts.base + '#' + path, { waitUntil: 'load' }); };
    const shot = (file) => page.screenshot({ path: file, fullPage: true }).catch(() => {});
    const csp = () => page.evaluate(() => window.__csp);
    return { page, ctx, wallet, errors, text, go, waitText, click, header, connect, setAccount, setChain, open, shot, csp };
  }

  /** Gas used and status for every transaction that reached the node. */
  async function settle() {
    for (const t of txLog) {
      if (!t.hash || t.receipt) continue;
      const r = await rpc('eth_getTransactionReceipt', [t.hash]);
      if (r) t.receipt = { gasUsed: Number(r.gasUsed), status: r.status === '0x1' ? 'success' : 'reverted', block: Number(r.blockNumber) };
    }
    return txLog;
  }

  return { browser, rpc, txLog, blocked, rpcErrors, newSession, warp, syncClock, settle, close: () => browser.close() };
}

export const loadJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
