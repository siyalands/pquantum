#!/usr/bin/env node
// Counts RPC traffic, console errors, CSP violations and long tasks per page of a running build, in the installed
// Google Chrome (puppeteer-core, throwaway profile, no wallet).
//
// Usage: node scripts/measure.mjs [base-url=http://127.0.0.1:4173/] [idle-seconds=60] [pages=home,mine,...]
//
// "load" = everything in the first LOAD_S seconds after navigation; "idle/min" = what follows, scaled to a minute.
// JSON-RPC calls are counted inside HTTP batches too (one POST with an array of N calls counts N calls).
import puppeteer from 'puppeteer-core';

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const IDLE_S = Number(process.argv[3] ?? 60);
const only = process.argv[4]?.split(',');
const LOAD_S = 10;
const PAGES = [['home', '/'], ['mine', '/mine'], ['collection', '/collection'], ['mynfts', '/collection/mine'], ['nft-1', '/nft/1'], ['token', '/token'], ['docs', '/docs']];
const origin = new URL(base).origin;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});

async function run([name, path]) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const t0 = Date.now();
  const rpc = []; // {t, calls, methods, host, status}
  const other3p = new Set();
  const errors = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.origin === origin || u.protocol === 'data:' || u.protocol === 'blob:') return;
    if (r.method() === 'POST' && r.postData()) {
      try {
        const body = JSON.parse(r.postData());
        const arr = Array.isArray(body) ? body : [body];
        rpc.push({ t: Date.now() - t0, calls: arr.length, methods: arr.map((x) => x.method), host: u.host });
        return;
      } catch { /* not JSON-RPC */ }
    }
    if (r.method() !== 'OPTIONS') other3p.add(u.origin);
  });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message).slice(0, 200)));
  await page.evaluateOnNewDocument(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    window.__long = [];
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true }); } catch {}
  });
  await page.goto(base + '#' + path, { waitUntil: 'load', timeout: 60000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, (LOAD_S + IDLE_S) * 1000 - (Date.now() - t0)));
  const { csp, long } = await page.evaluate(() => ({ csp: window.__csp, long: window.__long }));
  const sum = (xs) => xs.reduce((s, x) => s + x.calls, 0);
  const load = rpc.filter((x) => x.t < LOAD_S * 1000);
  const idle = rpc.filter((x) => x.t >= LOAD_S * 1000);
  const methods = {};
  for (const x of rpc) for (const m of x.methods) methods[m] = (methods[m] ?? 0) + 1;
  await ctx.close();
  return {
    name,
    loadHttp: load.length, loadCalls: sum(load),
    idleHttpPerMin: +((idle.length * 60) / IDLE_S).toFixed(1), idleCallsPerMin: +((sum(idle) * 60) / IDLE_S).toFixed(1),
    hosts: [...new Set(rpc.map((x) => x.host))].join(' '), methods: JSON.stringify(methods),
    thirdParty: [...other3p].join(' '), consoleErrors: errors.length, csp: csp.length, longTasks: long.length, worstLongTask: Math.max(0, ...long),
    _errors: errors.slice(0, 5), _csp: csp.slice(0, 5),
  };
}

try {
  const res = await Promise.all(PAGES.filter(([n]) => !only || only.includes(n)).map(run));
  console.table(res.map(({ _errors, _csp, methods, ...r }) => r));
  for (const r of res) {
    console.log(`${r.name} methods ${r.methods}`);
    if (r._errors.length) console.log(`${r.name} console errors:`, r._errors);
    if (r._csp.length) console.log(`${r.name} CSP violations:`, r._csp);
  }
} finally {
  await browser.close();
}
