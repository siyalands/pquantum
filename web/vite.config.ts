/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const minerDir = fileURLToPath(new URL('../miner', import.meta.url));

// pq-miner is linked from ../miner (package.json: "pq-miner": "file:../miner"). It is plain ESM that creates its
// workers with `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` and fetches its wasm with
// `new URL('../../wasm/pq_rho.wasm', import.meta.url)`. Vite rewrites both patterns in dev and in the build as long
// as the package is NOT pre-bundled (pre-bundling moves the files and breaks the relative URLs) and workers are ES
// modules. See README.md, "Miner integration".
export default defineConfig({
  plugins: [react()],
  base: './',
  optimizeDeps: { exclude: ['pq-miner'] },
  worker: { format: 'es' },
  server: { fs: { allow: ['.', minerDir] } },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 900 },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
