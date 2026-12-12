# PQuantum website

Static single-page site (React 19, Vite 8, TypeScript, wagmi 3, viem 2). No backend: every value is read from the
chain over public RPC, and every transaction is signed in the visitor's own wallet.

## Run

```sh
npm install
npm run dev        # sync, then Vite dev server
npm test           # unit tests (maths, metadata, RPC failover pool, transaction guard, routes, source rules)
npm run build      # sync, typecheck, production build into dist/
npm run check:rpc  # test every RPC endpoint in src/config/rpc-endpoints.json (add --candidates for the survey list)
node scripts/serve-dist.mjs 4173   # serve dist/ with the vercel.json headers (CSP etc.) and brotli
node scripts/e2e.mjs http://127.0.0.1:4173/ wallet,failover,interact,mine   # browser checks (see the file)
node scripts/measure.mjs http://127.0.0.1:4173/ 60                          # RPC requests per page
```

Security, performance and RPC notes, with measurements: `HARDENING.txt`.

`npm run sync` (run by dev and build) copies from the repository into `src/generated/` and `public/`:
deployment manifests from `contracts/integration/deployments/` (31337 only with `SYNC_LOCAL=1`), the ABIs,
WOFF2 subsets of the IBM Plex Mono fonts (with `subset-font`) and the licence, the brand marks, the Terminal art generator from `art/terminal/`
and three small benchmark curves from the miner's test data.
It also generates `public/llms.txt` and `public/llms-full.txt` (guidance for AI agents, `scripts/llms.mjs`) from the
manifests and ABIs, checked against `docs/SPEC.md`; any mismatch stops the build.

## Site mode (`site.config.json`, `VITE_SITE_MODE`)

The build has two modes, chosen at build time (`src/siteMode.ts`, applied by the `pq-site-mode` plugin in
`vite.config.ts`):

- `soon`: the coming-soon page, `src/soon/` (static HTML, its CSS, the two fonts and an 8 kB script: the toy
  demo, `ui.ts` and `share.ts`). Every route shows it; no React, wallet or chain code is built, and the first load
  is those files only. The **Break a lock** button (`ui.ts`) loads `trial.ts` with a dynamic import on click:
  pq-miner (its workers and wasm, own files only) solves one real 56-bit trial lock derived as in SPEC 5 from a
  random value made in the browser (`MemoryStorage`: nothing stored, nothing sent; no RPC, no wallet), pauses while
  the tab is hidden, re-verifies `k·G = P` with `verifyLock` before showing the result, and offers an X share
  link (`x.com/intent/post`) built only from the measured bit size and time. `TRIAL_BITS` in `trial.ts` sets the
  size (56: about 2.4 × 10^8 curve operations expected; ~1.5 s on 16 fast cores, a few seconds on a typical laptop). `public/llms.txt`, `public/llms-full.txt`, `public/abi/` and
  `public/deployments/` are still generated and drift-checked by `npm run sync`, but are left out of `dist/`, and
  `dist/robots.txt` drops the llms.txt lines. **Default for `npm run build` when the variable is unset**, so a
  deployment with no settings shows this page.
- `app`: the full site, exactly as before. **Default for `npm run dev`.**

```sh
npm run build                          # soon
VITE_SITE_MODE=app npm run build       # full site
VITE_SITE_MODE=soon npm run dev        # preview the soon page with hot reload
```

The committed launch switch is `site.config.json`: `"siteMode": "soon"` or `"app"` decides what a plain
`npm run build` makes, so a push switches the hosted site. `VITE_SITE_MODE`, when set, wins over the file (keep it
unset on the host); any other value stops the build. `npm run dev` shows the full site either way. The same file
holds `"tradeUrl": { "<chainId>": "<url>" }`: when set, the Token page shows an outbound **Trade PQ** link (new
tab, `rel="noopener noreferrer"`) once the pool is open; it must be https on `app.uniswap.org` or `fomo.family`
(`src/config/published.mjs`), anything else stops the build; `""` shows nothing. The site has no swap form. The CSP in `vercel.json` cannot vary by mode; the full site's policy is a superset of what the soon page
needs (`'self'`, plus `'wasm-unsafe-eval'` and `worker-src 'self'` for the trial), and the soon page adds a
stricter `<meta>` CSP of its own (no RPC origins in `connect-src`). The social cards (1200 x 630) are made by
`node scripts/og-image.mjs` (not part of the build): `public/og.png` says SOON and belongs to the coming-soon
page; `public/og-app.png` is the card of the full site, and an app build also writes it over `dist/og.png` so
links shared earlier lose the word SOON.

## Mainnet and the published set

Rule (`src/config/published.mjs`): as soon as a manifest for chain id 1 is synced, the **production build**,
`public/deployments/`, `public/abi/` and the llms files describe Ethereum mainnet only. No TESTNET strip, no
Sepolia wording, no network selector, no testnet ABIs; the wallet is asked for Ethereum mainnet. `npm run dev`
keeps every synced manifest, so Sepolia stays usable for development. Without a mainnet manifest (today) the
build publishes Sepolia exactly as before. The constant `__TESTNETS__` (vite `define`) carries the rule into
the code; the `pq-published-set` plugin removes the other manifests and their RPC lists from the bundle.

Before `MINT_START` the Home and Mine pages count down on chain time. Locks can be mined in advance (SPEC 8.2, 9,
21.4) and are kept; the mint button stays locked until the chain has reached `MINT_START`, and the page changes
to open without a reload. While the launch level (86 bits) falls to the floor, the Mine page lists when each
level is accepted and suggests the lock that is ready first on this device.

`npm run prelaunch [-- --manifest <file> --dist <dir>]` checks a built site against a mainnet manifest (chain id,
ownerless variants, addresses in the bundle, no testnet wording, llms files, CSP against the RPC list, no
personal details) and exits non-zero unless it is ready. The launch procedure is section 7 of
`docs/MAINNET_RUNBOOK.txt`; `e2e/m1_mainnet.mjs` and `e2e/a2_gate_ui.mjs` rehearse it on a fork
(`e2e/mirror.mjs --config-switch` builds the scratch copy the way the launch does).

## Configuration

- `VITE_DEFAULT_CHAIN_ID`: optional. The default network is mainnet when its manifest exists, otherwise the
  first synced manifest (today Sepolia); the variable picks another synced one (development only).
- RPC: `src/config/rpc-endpoints.json` lists the public endpoints per chain (keyless, CORS-enabled, tested with
  `npm run check:rpc`; `logRange` is the largest eth_getLogs range each accepts, 0 = never send logs). Reads go
  through a failover pool (`src/web3/rpcPool.ts`): fastest healthy endpoint first, hedged after a short wait,
  retried elsewhere on timeout, 429, 5xx, bad JSON, wrong chain or a stale block height, with backoff.
- `VITE_RPC_URLS_<chainId>`: a dedicated provider, put in front of the public list (comma-separated, https only).
  `VITE_RPC_LOG_RANGE_<chainId>` sets its eth_getLogs range (default 1000). Anything in a `VITE_` variable is
  public in the built site, so only use a key that is restricted to this site's origin. The build fails unless the
  provider's origin is also in `connect-src` of the CSP in `vercel.json`; add it there.
- `VITE_WALLETCONNECT_PROJECT_ID`: not used yet. WalletConnect needs a project ID from Reown (an account), the
  optional package `@walletconnect/ethereum-provider`, the `walletConnect()` connector in `src/web3/config.ts`
  and CSP additions (`connect-src wss://relay.walletconnect.org https://rpc.walletconnect.org
  https://pulse.walletconnect.org`, `frame-src https://verify.walletconnect.org`, and its explorer images). Without
  it, the site supports every browser-extension wallet (EIP-6963) and in-app wallet browsers.

## Miner integration

The site depends on `pq-miner` as `file:../miner` and uses it unchanged. Vite settings that make it work:
`optimizeDeps.exclude: ['pq-miner']` (keeps `new URL('./worker.js', import.meta.url)` and the WASM URL intact),
`worker.format: 'es'`, and `server.fs.allow` including `../miner`. One `MinerClient` per tab
(`src/state/miner.tsx`, a module store loaded only by the Mine page or when a job is running) with `IndexedDbStorage('pquantum-miner')`, so jobs and solutions survive reloads.
The speed benchmark runs the real `Miner` on throwaway test curves with an unreachable distinguished-point rate.

In `npm run dev` only, the Mine page has a "Mine for address" field to mine without a wallet. It is compiled out of
production builds (`import.meta.env.DEV` is the constant `false` there).

## Transactions

All writes go through `src/state/tx.ts`: the transaction guard (`src/lib/txGuard.ts`: manifest contracts and
chain only, an allowlist of functions, exact mint price, no ETH on anything else, gas cap), switch chain, read-only
preflight, `simulateContract`, the node's gas estimate plus headroom (mints +50 %, others +25 %), a preview of
target, value, gas and calldata on the page, a last check of the wallet's chain and account, then
`eth_sendTransaction` in the wallet. The site never asks for signatures (`personal_sign`, typed data) or approvals.

## Screenshots

`node scripts/screenshots.mjs [base-url]` drives the installed Google Chrome (puppeteer-core) and writes
full-page desktop (1440 px) and mobile (390 px) screenshots of every page into `screenshots/`.
