#!/usr/bin/env node
// Builds the full site (VITE_SITE_MODE=app) for an end-to-end run WITHOUT touching the repository: it lays out a
// scratch mirror of the repo (web/ copied without node_modules, dist and .env files; everything else linked), puts
// one deployment manifest in it, adds the RPC origin of the fork to the copy of vercel.json (the build refuses an
// RPC origin that the CSP does not allow) and runs the normal `npm run build` there with the documented variables:
//
//   VITE_SITE_MODE=app  VITE_RPC_URLS_<chainId>=<https url of the fork>  VITE_RPC_LOG_RANGE_<chainId>=<n>
//
// Usage:
//   node e2e/mirror.mjs --out <scratch dir> --manifest <deployments/<chainId>.json> --rpc <https url>
//        [--config-switch] [--trade-url <https url>]
//
// --config-switch  rehearses the launch switch of docs/MAINNET_RUNBOOK.txt: the copy's site.config.json gets
//                  "siteMode": "app" and the build runs WITHOUT VITE_SITE_MODE and VITE_DEFAULT_CHAIN_ID.
// --trade-url      puts an outbound trade link for this chain into the copy's site.config.json.
//
// VITE_RPC_URLS_<chainId> accepts https only, and an anvil fork speaks plain http on 127.0.0.1. The browser harness
// (harness.mjs) therefore serves the https alias given here from the fork by request interception, and blocks the
// public endpoints that stay in the bundle as failover, so no read can reach the real network.
// The mirror never contains a .env file and this script reads none.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(web, '..');
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
const out = resolve(arg('out') ?? '');
const manifestPath = resolve(arg('manifest') ?? '');
const rpcUrl = arg('rpc');
if (!arg('out') || !arg('manifest') || !rpcUrl) { console.error('usage: mirror.mjs --out <dir> --manifest <file> --rpc <https url>'); process.exit(2); }
if (out.startsWith(repo + '/') || out === repo) { console.error('--out must be outside the repository'); process.exit(2); }
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const chainId = manifest.chainId;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// everything the build reads outside web/, linked
for (const d of ['miner', 'art', 'brand', 'docs', 'curves']) if (existsSync(join(repo, d))) symlinkSync(join(repo, d), join(out, d));
mkdirSync(join(out, 'contracts', 'integration', 'deployments'), { recursive: true });
symlinkSync(join(repo, 'contracts', 'integration', 'abi'), join(out, 'contracts', 'integration', 'abi'));
writeFileSync(join(out, 'contracts', 'integration', 'deployments', `${chainId}.json`), JSON.stringify(manifest, null, 2) + '\n');
// web/, copied (no node_modules, no build output, no env files)
const skip = new Set(['node_modules', 'dist', 'screenshots', '.vercel', 'tsconfig.tsbuildinfo']);
mkdirSync(join(out, 'web'));
for (const f of readdirSync(web)) {
  if (skip.has(f) || f.startsWith('.env')) continue;
  cpSync(join(web, f), join(out, 'web', f), { recursive: true });
}
symlinkSync(join(web, 'node_modules'), join(out, 'web', 'node_modules'));
// the copy's CSP must allow the fork alias
const vercelFile = join(out, 'web', 'vercel.json');
const origin = new URL(rpcUrl).origin;
writeFileSync(vercelFile, readFileSync(vercelFile, 'utf8').replace("connect-src 'self'", `connect-src 'self' ${origin}`));

// A test deployment with another START_BITS (a low difficulty for scripted mints): the site's build checks the
// manifest constants against the SPEC and refuses it. In the copy only, that one expectation follows the manifest.
const startBits = manifest.constants?.startBits;
if (startBits !== undefined && startBits !== 54) {
  const llms = join(out, 'web', 'scripts', 'llms.mjs');
  const src = readFileSync(llms, 'utf8');
  if (!src.includes('const expect = { startBits: 54,')) { console.error('mirror: scripts/llms.mjs changed; cannot relax the START_BITS check'); process.exit(1); }
  writeFileSync(llms, src.replace('const expect = { startBits: 54,', `const expect = { startBits: ${Number(startBits)},`));
  console.log(`mirror: START_BITS ${startBits} is not the SPEC value; the copy's build check was relaxed for it (the generated llms.txt of this build is not for publication)`);
}

const configSwitch = process.argv.includes('--config-switch');
const tradeUrl = arg('trade-url');
if (configSwitch || tradeUrl) {
  const file = join(out, 'web', 'site.config.json');
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  if (configSwitch) cfg.siteMode = 'app';
  if (tradeUrl) cfg.tradeUrl = { ...cfg.tradeUrl, [String(chainId)]: tradeUrl };
  writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
}
const env = { ...process.env, [`VITE_RPC_URLS_${chainId}`]: rpcUrl, [`VITE_RPC_LOG_RANGE_${chainId}`]: '100000' };
delete env.VITE_SITE_MODE;
delete env.VITE_DEFAULT_CHAIN_ID;
if (!configSwitch) Object.assign(env, { VITE_SITE_MODE: 'app', VITE_DEFAULT_CHAIN_ID: String(chainId) });
const r = spawnSync('npm', ['run', 'build'], { cwd: join(out, 'web'), env, stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(`mirror: built ${join('web', 'dist')} for chain ${chainId} with RPC ${origin}`);
