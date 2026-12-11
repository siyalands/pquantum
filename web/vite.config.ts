/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ONLY_PUBLIC, ENTRY, resolveSiteMode, SOON_ROBOTS, type SiteMode } from './src/siteMode.ts';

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
      const manifests = new Set(
        Object.keys(list.chains).filter((id) => {
          try {
            readFileSync(new URL(`./src/generated/deployments/${id}.json`, import.meta.url));
            return true;
          } catch {
            return false;
          }
        }),
      );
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
        if (site !== 'soon') return;
        const dist = join(webDir, outDir);
        for (const f of APP_ONLY_PUBLIC) rmSync(join(dist, f), { recursive: true, force: true });
        writeFileSync(join(dist, 'robots.txt'), SOON_ROBOTS);
      },
    },
  };
}

// pq-miner is linked from ../miner (package.json: "pq-miner": "file:../miner"). It is plain ESM that creates its
// workers with `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` and fetches its wasm with
// `new URL('../../wasm/pq_rho.wasm', import.meta.url)`. Vite rewrites both patterns in dev and in the build as long
// as the package is NOT pre-bundled (pre-bundling moves the files and breaks the relative URLs) and workers are ES
// modules. See README.md, "Miner integration".
export default defineConfig(({ command, mode }) => ({
  plugins: [react(), preloadFonts(), cspMatchesRpc(mode), siteMode(resolveSiteMode(loadEnv(mode, webDir, 'VITE_').VITE_SITE_MODE, command))],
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
}));
