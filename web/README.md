# PQuantum website

Static single-page site (React 19, Vite 8, TypeScript, wagmi 3, viem 2). No backend: every value is read from the
chain over public RPC, and every transaction is signed in the visitor's own wallet.

## Run

```sh
npm install
npm run dev        # sync, then Vite dev server
npm test           # unit tests (maths, formatting, metadata)
npm run build      # sync, typecheck, production build into dist/
npm run preview    # serve dist/
```

`npm run sync` (run by dev and build) copies from the repository into `src/generated/` and `public/`:
deployment manifests from `contracts/integration/deployments/` (31337 only with `SYNC_LOCAL=1`), the ABIs,
the IBM Plex Mono fonts and licence, the brand marks, the Terminal art generator from `art/terminal/`
and three small benchmark curves from the miner's test data.

## Configuration

- `VITE_DEFAULT_CHAIN_ID` (default `11155111`, Sepolia). A chain appears only if a manifest exists for it.
- `VITE_RPC_URLS_<chainId>`: comma-separated RPC list, tried in order. Visitors can also set their own RPC in the
  footer ("RPC settings"); it is stored in localStorage.
- Defaults for Sepolia: publicnode, Tenderly gateway, 1rpc (all send CORS headers).

## Miner integration

The site depends on `pq-miner` as `file:../miner` and uses it unchanged. Vite settings that make it work:
`optimizeDeps.exclude: ['pq-miner']` (keeps `new URL('./worker.js', import.meta.url)` and the WASM URL intact),
`worker.format: 'es'`, and `server.fs.allow` including `../miner`. One `MinerClient` per tab
(`src/state/miner.tsx`) with `IndexedDbStorage('pquantum-miner')`, so jobs and solutions survive reloads.
The speed benchmark runs the real `Miner` on throwaway test curves with an unreachable distinguished-point rate.

In `npm run dev` only, the Mine page has a "Mine for address" field to mine without a wallet.

## Transactions

All writes go through `src/state/tx.ts`: switch chain, read-only preflight, `simulateContract`, the node's gas
estimate plus headroom (mints: +50 %, plus 600,000 when the mint may open the pool), then the wallet.

## Screenshots

`node scripts/screenshots.mjs [base-url]` drives the installed Google Chrome (puppeteer-core) and writes
full-page desktop (1440 px) and mobile (390 px) screenshots of every page into `screenshots/`.
