/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ONLY_PUBLIC, ENTRY, OG, resolveSiteMode, SOON_ROBOTS, type SiteMode } from './src/siteMode.ts';
import { MAINNET, parseSiteConfig, publishedChainIds } from './src/config/published.mjs';

const minerDir = fileURLToPath(new URL('../miner', import.meta.url));
const webDir = fileURLToPath(new URL('.', import.meta.url));

/** Preload the two font files the first view uses (regular text and headings). */
function preloadFonts(): Plugin {
  return {
    name: 'pq-preload-fonts',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((f) => /IBMPlexMono-(Regular|SemiBold)-[\w-]+\.woff2$/.test(f));
        return files.map((f) => ({ tag: 'link', attrs: { rel: 'preload', href: `./${f}`, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' as const }));
      },
    },
  };
}

/**
 * The CSP in vercel.json must allow exactly the RPC origins the build uses (src/config/rpc-endpoints.json plus any
 * VITE_RPC_URLS_<chainId>). A dedicated provider added by env var but not to the CSP would be blocked in browsers,
 * so the build stops with instructions instead of shipping a site that cannot read the chain.
 */
function cspMatchesRpc(mode: string): Plugin {
  return {
    name: 'pq-csp-rpc-check',
    apply: 'build',
    buildStart() {
      const env = loadEnv(mode, webDir, 'VITE_');
      const list = JSON.parse(readFileSync(new URL('./src/config/rpc-endpoints.json', import.meta.url), 'utf8')) as { chains: Record<string, { url: string }[]> };
      const manifests = new Set(publishedNow().map(String));
      const origins = new Set<string>();
      for (const [id, eps] of Object.entries(list.chains)) {
        if (!manifests.has(id)) continue;
        for (const e of eps) origins.add(new URL(e.url).origin);
        for (const u of (env[`VITE_RPC_URLS_${id}`] ?? '').split(/[\s,]+/).filter(Boolean)) origins.add(new URL(u).origin);
      }
      const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
      const csp: string = vercel.headers.flatMap((h: { headers: { key: string; value: string }[] }) => h.headers).find((h: { key: string }) => h.key === 'Content-Security-Policy')?.value ?? '';
      const connect = (csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('connect-src')) ?? '').split(/\s+/).slice(1);
      const allowed = new Set(connect.filter((s) => s.startsWith('https://')));
      const missing = [...origins].filter((o) => !allowed.has(o));
      if (missing.length) this.error(`vercel.json CSP connect-src does not allow these RPC origins: ${missing.join(' ')}. Add them to connect-src (and nothing else).`);
      const allRpc = new Set(Object.values(list.chains).flat().map((e) => new URL(e.url).origin));
      for (const id of Object.keys(list.chains)) for (const u of (env[`VITE_RPC_URLS_${id}`] ?? '').split(/[\s,]+/).filter(Boolean)) allRpc.add(new URL(u).origin);
      const extra = [...allowed].filter((o) => !allRpc.has(o));
      if (extra.length) this.error(`vercel.json CSP connect-src allows origins that are not RPC endpoints: ${extra.join(' ')}`);
    },
  };
}

/**
 * VITE_SITE_MODE (src/siteMode.ts). In soon mode index.html is replaced by src/soon/index.html (a static page whose
 * only script is the small animation in src/soon/main.ts, so none of the app's code is built or fetched), and the
 * deployment files from public/ (llms.txt, llms-full.txt, abi/, deployments/) are removed from dist; robots.txt
 * loses its llms.txt lines. sync.mjs still generates and checks them, so drift still stops the build.
 */
function siteMode(site: SiteMode): Plugin {
  let outDir = 'dist';
  return {
    name: 'pq-site-mode',
    configResolved(c) {
      outDir = c.build.outDir;
      if (c.command === 'build') c.logger.info(`site mode: ${site}`);
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return site === 'soon' ? readFileSync(join(webDir, ENTRY.soon.html), 'utf8') : html;
      },
    },
    closeBundle: {
      order: 'post',
      handler() {
        const dist = join(webDir, outDir);
        if (site === 'app') {
          // The launched site has no card that says SOON, under either file name.
          copyFileSync(join(dist, OG.app), join(dist, OG.soon));
          return;
        }
        for (const f of APP_ONLY_PUBLIC) rmSync(join(dist, f), { recursive: true, force: true });
        writeFileSync(join(dist, 'robots.txt'), SOON_ROBOTS);
      },
    },
  };
}

/** Chain ids of the manifests scripts/sync.mjs put into src/generated/deployments/ (it runs before every build). */
function syncedChainIds(): number[] {
  const dir = join(webDir, 'src', 'generated', 'deployments');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((f) => /^(\d+)\.json$/.exec(f)?.[1]).filter((x): x is string => !!x).map(Number);
}
/** The published set (src/config/published.mjs): mainnet alone once its manifest exists. */
const publishedNow = () => publishedChainIds(syncedChainIds());

/**
 * A production build contains the published set only. With a mainnet manifest that means: no testnet manifest, no
 * testnet RPC endpoint and (through the __TESTNETS__ constant, which removes the code that uses them) no testnet
 * network, ABI or wording in the bundle. The dev server keeps every synced manifest.
 */
function publishedSet(testnets: boolean): Plugin {
  const keep = new Set(publishedNow().map(String));
  return {
    name: 'pq-published-set',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (testnets) return null;
      const file = id.split('?')[0].replace(/\\/g, '/');
      const dep = /\/src\/generated\/deployments\/(\d+)\.json$/.exec(file);
      if (dep) return keep.has(dep[1]) ? null : { code: 'null', map: null };
      if (file.endsWith('/src/config/rpc-endpoints.json')) {
        const all = JSON.parse(code) as { chains: Record<string, unknown> };
        return { code: JSON.stringify({ chains: Object.fromEntries(Object.entries(all.chains).filter(([k]) => keep.has(k))) }), map: null };
      }
      return null;
    },
  };
}

const siteConfig = parseSiteConfig(JSON.parse(readFileSync(join(webDir, 'site.config.json'), 'utf8')));

// pq-miner is linked from ../miner (package.json: "pq-miner": "file:../miner"). It is plain ESM that creates its
// workers with `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` and fetches its wasm with
// `new URL('../../wasm/pq_rho.wasm', import.meta.url)`. Vite rewrites both patterns in dev and in the build as long
// as the package is NOT pre-bundled (pre-bundling moves the files and breaks the relative URLs) and workers are ES
// modules. See README.md, "Miner integration".
export default defineConfig(({ command, mode }) => {
  // Testnets are part of a build unless it is a production build with a mainnet manifest.
  const testnets = command !== 'build' || !publishedNow().includes(MAINNET);
  return {
  plugins: [react(), preloadFonts(), cspMatchesRpc(mode), publishedSet(testnets), siteMode(resolveSiteMode(loadEnv(mode, webDir, 'VITE_').VITE_SITE_MODE, command, siteConfig.siteMode))],
  define: {
    __TESTNETS__: JSON.stringify(testnets),
    // Outbound "Trade PQ" links per chain id, already validated (https, allowlisted host); {} = none.
    __TRADE_URLS__: JSON.stringify(siteConfig.tradeUrl),
  },
  base: './',
  optimizeDeps: { exclude: ['pq-miner'] },
  worker: { format: 'es' },
  server: { fs: { allow: ['.', minerDir] } },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 300,
    assetsInlineLimit: 0, // fonts and the wasm stay separate, long-cached files
  },
  test: { include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'], environment: 'node' },
  };
});
