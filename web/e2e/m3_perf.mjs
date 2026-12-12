#!/usr/bin/env node
// M3: performance sanity of the app build against a local fork: Largest Contentful Paint and layout shift per page
// (cold cache, each page in a fresh browser context), and interaction latency in the style of INP (Event Timing,
// the worst interaction of a click-through), on a desktop profile and on a phone-sized viewport with the CPU
// throttled 4x. Headless Chrome on the machine that serves the files, so network time is near zero: these numbers
// bound the site's own work (script, layout, first chain reads), not a visitor's connection.
//
//   node e2e/m3_perf.mjs --base http://127.0.0.1:4181/ --fork http://127.0.0.1:8711 --manifest <deployments/1.json>
//
// Limits checked (Core Web Vitals "good"): LCP <= 2.5 s, CLS <= 0.1, worst interaction <= 200 ms.
import { resolve } from 'node:path';
import { launch, DEV, sleep, Checks, loadJson } from './harness.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const base = arg('base', 'http://127.0.0.1:4181/');
const forkRpc = arg('fork', 'http://127.0.0.1:8711');
const alias = arg('alias', 'https://pq-fork.localhost');
const manifest = loadJson(resolve(arg('manifest')));
const endpoints = loadJson(new URL('../src/config/rpc-endpoints.json', import.meta.url)).chains[String(manifest.chainId)];
const PAGES = ['/', '/mine', '/collection', '/token', '/docs'];
const PROFILES = [
  { name: 'desktop', viewport: { width: 1440, height: 900 }, cpu: 1 },
  { name: 'phone, CPU 4x slower', viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, cpu: 4 },
];
const R = new Checks();
setTimeout(() => { console.error('m3: global timeout'); process.exit(3); }, 10 * 60_000).unref();

const h = await launch({ base, forkRpc, alias, chainId: manifest.chainId, publicRpcOrigins: endpoints.map((e) => new URL(e.url).origin) });
const observers = () => {
  window.__perf = { lcp: 0, cls: 0, events: [], long: 0 };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.lcp = Math.max(window.__perf.lcp, e.startTime); }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch { /* unsupported */ }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch { /* unsupported */ }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) window.__perf.events.push({ name: e.name, d: Math.round(e.duration) }); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch { /* unsupported */ }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.long = Math.max(window.__perf.long, Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch { /* unsupported */ }
};
const table = [];
try {
  await h.syncClock();
  for (const prof of PROFILES) {
    for (const path of PAGES) {
      const s = await h.newSession({ account: DEV[7], viewport: prof.viewport });
      const cdp = await s.page.createCDPSession();
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: prof.cpu });
      await s.page.evaluateOnNewDocument(observers);
      await s.open(path);
      await sleep(3500);
      const p = await s.page.evaluate(() => window.__perf);
      table.push({ profile: prof.name, page: path, lcp: Math.round(p.lcp), cls: Number(p.cls.toFixed(3)), long: p.long });
      await s.ctx.close();
    }
    // interactions: one session, navigation by the header links, the level radios, the details toggles
    const s = await h.newSession({ account: DEV[7], viewport: prof.viewport });
    const cdp = await s.page.createCDPSession();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: prof.cpu });
    await s.page.evaluateOnNewDocument(observers);
    await s.open('/');
    await sleep(2500);
    let clicks = 0;
    const tap = async (sel) => { const el = await s.page.$(sel); if (!el) return; try { await el.click(); clicks++; } catch { /* covered or off-screen */ } await sleep(450); };
    for (const path of ['/mine', '/collection', '/token', '/docs', '/']) {
      await s.go(path);
      clicks++;
      await sleep(900);
      if (path === '/mine') { await tap('input[name=level]:not(:checked)'); await tap('input[name=level]:not(:checked)'); }
      await tap('main details > summary');
      await tap('main a[href^="#/"]');
    }
    await sleep(600);
    const p = await s.page.evaluate(() => window.__perf);
    const worst = p.events.reduce((m, e) => Math.max(m, e.d), 0);
    table.push({ profile: prof.name, page: `interactions (${clicks} actions, ${p.events.length} timed events)`, inp: worst, long: p.long });
    const errs = s.errors.filter((e) => !/Failed to load resource|net::ERR_FAILED/.test(e));
    R.check(prof.name, 'no console error and no CSP violation during the click-through', errs.length === 0 && (await s.csp()).length === 0, errs.slice(0, 2).join(' | '));
    await s.ctx.close();
    const rows = table.filter((t) => t.profile === prof.name);
    const pages = rows.filter((t) => t.lcp !== undefined);
    R.check(prof.name, 'LCP <= 2.5 s on every page', pages.every((t) => t.lcp > 0 && t.lcp <= 2500), pages.map((t) => `${t.page} ${t.lcp} ms`).join(', '));
    R.check(prof.name, 'CLS <= 0.1 on every page', pages.every((t) => t.cls <= 0.1), pages.map((t) => `${t.page} ${t.cls}`).join(', '));
    R.check(prof.name, 'worst interaction (INP-style) <= 200 ms', worst > 0 ? worst <= 200 : true, worst > 0 ? `${worst} ms` : 'every interaction was faster than the 16 ms reporting threshold');
  }
} catch (e) {
  R.check('run', 'completed', false, String(e?.stack ?? e).slice(0, 300));
} finally {
  await h.close().catch(() => {});
}
console.log('\nprofile                 page                                              LCP ms   CLS    worst interaction ms   longest task ms');
for (const t of table) console.log(`${t.profile.padEnd(23)} ${t.page.padEnd(48)} ${String(t.lcp ?? '').padStart(7)} ${String(t.cls ?? '').padStart(6)} ${String(t.inp ?? '').padStart(12)} ${String(t.long).padStart(20)}`);
console.log(`\nM3: ${R.summary()}`);
process.exit(R.failed ? 1 : 0);
