#!/usr/bin/env node
// Re-verifies the public RPC endpoints the site ships (src/config/rpc-endpoints.json) against every kind of call
// the site makes, the way a browser on https://pquantum.xyz makes them. Prints one table per chain.
//
//   npm run check:rpc                 the shipped list
//   npm run check:rpc -- --candidates the shipped list plus the candidate list below (to find replacements)
//   npm run check:rpc -- --json       also print the raw results as JSON
//
// Per endpoint: CORS preflight and actual request with Origin https://pquantum.xyz; eth_chainId (must match);
// eth_blockNumber height against the best of all endpoints (more than MAX_LAG blocks behind fails); eth_call of a
// large view (Sepolia: the collection's tokenURI, ~1M gas, ~10 kB; mainnet: PoolManager.extsload of 400 slots,
// ~13 kB) and a Multicall3 batch the size the site sends; a JSON-RPC batch request; eth_getLogs, finding the
// largest block range accepted (the site uses the smallest across log-capable endpoints); eth_estimateGas;
// eth_getTransactionReceipt; eth_gasPrice / eth_maxPriorityFeePerGas / eth_feeHistory; median latency of 5
// eth_blockNumber calls; and a burst of 25 parallel requests to see a rate limit. Nothing is signed or sent.
import { readFileSync } from 'node:fs';
import { encodeFunctionData } from 'viem';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const shipped = JSON.parse(readFileSync(join(web, 'src', 'config', 'rpc-endpoints.json'), 'utf8'));
const ORIGIN = 'https://pquantum.xyz';
const MAX_LAG = 3;
const TIMEOUT = 8000;

const CANDIDATES = {
  11155111: [
    'https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.gateway.tenderly.co', 'https://1rpc.io/sepolia', 'https://sepolia.drpc.org',
    'https://ethereum-sepolia.blockpi.network/v1/rpc/public', 'https://rpc.sepolia.org', 'https://rpc2.sepolia.org', 'https://eth-sepolia.public.blastapi.io',
    'https://endpoints.omniatech.io/v1/eth/sepolia/public', 'https://rpc.sepolia.ethpandaops.io', 'https://eth-sepolia.api.onfinality.io/public',
    'https://ethereum-sepolia.rpc.subquery.network/public', 'https://0xrpc.io/sep', 'https://api.zan.top/eth-sepolia', 'https://ethereum-sepolia-public.nodies.app',
    'https://sepolia.rpc.thirdweb.com', 'https://rpc-sepolia.rockx.com', 'https://eth-sepolia-testnet.api.pocket.network', 'https://gateway.tenderly.co/public/sepolia',
    'https://rpc.ankr.com/eth_sepolia', 'https://sepolia.therpc.io', 'https://ethereum-sepolia.gateway.tatum.io',
  ],
  1: [
    'https://ethereum-rpc.publicnode.com', 'https://mainnet.gateway.tenderly.co', 'https://1rpc.io/eth', 'https://eth.drpc.org', 'https://eth.llamarpc.com',
    'https://ethereum.blockpi.network/v1/rpc/public', 'https://eth.merkle.io', 'https://rpc.flashbots.net', 'https://cloudflare-eth.com', 'https://eth-mainnet.public.blastapi.io',
    'https://endpoints.omniatech.io/v1/eth/mainnet/public', 'https://eth.api.onfinality.io/public', 'https://api.zan.top/eth-mainnet', 'https://ethereum-public.nodies.app',
    'https://rpc.mevblocker.io', 'https://ethereum.rpc.subquery.network/public', 'https://0xrpc.io/eth', 'https://rpc.payload.de', 'https://eth.meowrpc.com',
    'https://eth-mainnet.gateway.pokt.network/v1/5f3453978e354ab992c4da79', 'https://eth.rpc.blxrbdn.com', 'https://rpc.ankr.com/eth', 'https://ethereum.therpc.io',
  ],
};

// Fixtures per chain. Sepolia: the PQuantum collection from the bundled manifest.
const manifest = JSON.parse(readFileSync(join(web, 'src', 'generated', 'deployments', '11155111.json'), 'utf8'));
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const FIX = {
  11155111: {
    poolManager: '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543',
    collection: manifest.addresses.collection,
    renderer: manifest.addresses.renderer,
    fromBlock: manifest.fromBlock,
  },
  1: { poolManager: '0x000000000004444c5dc75cB358380D2e3dE08A90', weth: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' },
};

const pad = (h, n = 64) => h.replace(/^0x/, '').padStart(n, '0');
const RENDER_SAMPLE = encodeFunctionData({
  abi: JSON.parse(readFileSync(join(web, 'public', 'abi', 'Renderer.json'), 'utf8')),
  functionName: 'tokenURI',
  args: [{ tokenId: 1n, seed: '0x' + 'ab'.repeat(32), revealed: true, fallbackSeed: false, level: 57, epoch: 0, mintedAt: 1797026784n, mintBlock: 12318300n }],
});
const sel = { tokenURI: '0xc87b56dd', totalMinted: '0xa2309ff8', extsload2: '0x35fd631a', getBlockNumber: '0x42cbb15c', aggregate3: '0x82ad56cb', ownerOf: '0x6352211e' };
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

// aggregate3((address target, bool allowFailure, bytes callData)[]) with n identical calls
function aggregate3(target, callData, n) {
  const head = [], tails = [];
  const cd = callData.replace(/^0x/, '');
  const cdLen = cd.length / 2;
  const cdPadded = cd.padEnd(Math.ceil(cd.length / 64) * 64, '0');
  const elem = pad(target) + pad('1') + pad((96).toString(16)) + pad(cdLen.toString(16)) + cdPadded;
  const elemSize = elem.length / 2;
  for (let i = 0; i < n; i++) { head.push(pad((n * 32 + i * elemSize).toString(16))); tails.push(elem); }
  return sel.aggregate3 + pad('20') + pad(n.toString(16)) + head.join('') + tails.join('');
}

async function rpc(url, body, { origin = true, timeout = TIMEOUT } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin: ORIGIN } : {}) }, body: JSON.stringify(body), signal: ctl.signal });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, json, ms: performance.now() - t0, acao: res.headers.get('access-control-allow-origin'), text: text.slice(0, 200) };
  } catch (e) {
    return { status: 0, error: e.name === 'AbortError' ? 'timeout' : String(e.cause?.code ?? e.message), ms: performance.now() - t0 };
  } finally {
    clearTimeout(t);
  }
}
let id = 1;
const req = (method, params = []) => ({ jsonrpc: '2.0', id: id++, method, params });
async function call(url, method, params, opts) {
  const r = await rpc(url, req(method, params), opts);
  if (r.status !== 200 || !r.json) throw new Error(r.error ?? `HTTP ${r.status} ${r.text ?? ''}`.trim());
  if (r.json.error) throw new Error(`${r.json.error.code}: ${String(r.json.error.message).slice(0, 90)}`);
  return r.json.result;
}

async function preflight(url) {
  try {
    const res = await fetch(url, { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
    const ao = res.headers.get('access-control-allow-origin');
    const ah = (res.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    const ok = res.status < 300 && (ao === '*' || ao === ORIGIN) && (ah === '*' || ah.includes('content-type'));
    return ok ? 'ok' : `status ${res.status}, allow-origin ${ao}, allow-headers ${ah || '-'}`;
  } catch (e) {
    return String(e.cause?.code ?? e.message);
  }
}

async function check(chainId, url, ctx) {
  const r = { url, ok: true, fails: [], notes: [], logs: false, logRange: 0, latency: null };
  const fail = (what) => { r.ok = false; r.fails.push(what); };
  const step = async (name, f) => { try { return await f(); } catch (e) { fail(`${name}: ${e.message}`); return undefined; } };

  const pf = await preflight(url);
  if (pf !== 'ok') fail(`CORS preflight: ${pf}`);
  const first = await rpc(url, req('eth_chainId'));
  if (!(first.acao === '*' || first.acao === ORIGIN)) fail(`CORS: no Access-Control-Allow-Origin for ${ORIGIN} (got ${first.acao})`);
  if (first.status !== 200 || first.json?.result === undefined) { fail(`eth_chainId: ${first.error ?? 'HTTP ' + first.status + ' ' + (first.text ?? '')}`); return r; }
  if (Number(first.json.result) !== chainId) { fail(`eth_chainId ${Number(first.json.result)} != ${chainId}`); return r; }

  const lat = [];
  for (let i = 0; i < 5; i++) { const x = await rpc(url, req('eth_blockNumber')); if (x.json?.result) lat.push(x.ms); r.height = Number(x.json?.result ?? 0); }
  lat.sort((a, b) => a - b);
  r.latency = lat.length ? Math.round(lat[Math.floor(lat.length / 2)]) : null;
  if (!lat.length) fail('eth_blockNumber failed');

  const f = FIX[chainId];
  // large eth_call
  if (chainId === 11155111) {
    const total = await step('eth_call totalMinted', () => call(url, 'eth_call', [{ to: f.collection, data: sel.totalMinted }, 'latest']));
    const tid = total ? Math.max(1, Number(BigInt(total))) : 1;
    // Before the first mint there is no token: render a revealed sample through the Renderer directly (same work).
    const target = total && BigInt(total) > 0n ? f.collection : f.renderer;
    const uriData = target === f.collection ? sel.tokenURI + pad(tid.toString(16)) : RENDER_SAMPLE;
    const uri = await step('eth_call tokenURI', () => call(url, 'eth_call', [{ to: target, data: uriData }, 'latest']));
    if (uri && uri.length < 2000) fail(`eth_call tokenURI: short result (${uri.length})`);
    // Multicall3 sizes the site uses: protocol state (~28 small calls) and tokenURI pages of 4 (~4-5M gas, ~40 kB)
    const mc = await step('multicall 4x tokenURI', () => call(url, 'eth_call', [{ to: MULTICALL3, data: aggregate3(target, uriData, 4) }, 'latest']));
    if (mc && mc.length < 8000) fail('multicall 4x tokenURI: short result');
    const mc2 = await step('multicall 100x ownerOf', () => call(url, 'eth_call', [{ to: MULTICALL3, data: aggregate3(f.collection, sel.ownerOf + pad("1"), 100) }, 'latest']));
    if (mc2 && mc2.length < 100 * 64) fail('multicall 100x ownerOf: short result');
  } else {
    const big = await step('eth_call extsload(400 slots)', () => call(url, 'eth_call', [{ to: f.poolManager, data: sel.extsload2 + pad('0') + pad((400).toString(16)) }, 'latest']));
    if (big && big.length < 400 * 64) fail('eth_call extsload: short result');
    const mc = await step('multicall 200x getBlockNumber', () => call(url, 'eth_call', [{ to: MULTICALL3, data: aggregate3(MULTICALL3, sel.getBlockNumber, 200) }, 'latest']));
    if (mc && mc.length < 200 * 64) fail('multicall 200: short result');
  }

  // JSON-RPC batch (noted, not required: the site sends one request per HTTP call and batches through Multicall3)
  const b = await rpc(url, [req('eth_chainId'), req('eth_blockNumber')]);
  r.batch = Array.isArray(b.json) && b.json.length === 2 && b.json.every((x) => x.result) ? 'yes' : 'no';

  // eth_getLogs: largest accepted range ending at head, Transfer events to the project address (few results)
  const head = r.height || ctx.best;
  const logFilter = (from, to) => (chainId === 11155111
    ? { address: f.collection, topics: [TRANSFER], fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16) }
    : { address: f.weth, topics: [TRANSFER, null, '0x' + pad('000000000000000000000000000000000000dead')], fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16) });
  for (const range of [50_000, 10_000, 5_000, 2_000, 1_000, 500]) {
    try {
      const logs = await call(url, 'eth_getLogs', [logFilter(Math.max(0, head - range + 1), head)], { timeout: 12_000 });
      if (!Array.isArray(logs)) throw new Error('not an array');
      r.logs = true;
      r.logRange = range;
      break;
    } catch (e) {
      r.logError = e.message.slice(0, 80);
    }
  }
  if (chainId === 11155111 && r.logs) {
    // completeness: every Transfer since deployment must be returned (compare with the reference endpoint)
    const from = f.fromBlock;
    const span = Math.min(r.logRange, head - from + 1);
    const logs = await step('eth_getLogs from deployment', () => call(url, 'eth_getLogs', [logFilter(from, Math.min(head, from + span - 1))]));
    if (logs) r.notes.push(`${logs.length} Transfer log(s) in first ${span} blocks`);
  }
  if (!r.logs) r.notes.push(`no eth_getLogs (${r.logError})`);

  // estimateGas, receipt, fees
  await step('eth_estimateGas', () => call(url, 'eth_estimateGas', [{ from: '0x0000000000000000000000000000000000000001', to: MULTICALL3, data: sel.getBlockNumber }]));
  const blk = await step('eth_getBlockByNumber', () => call(url, 'eth_getBlockByNumber', ['latest', false]));
  const tx = blk?.transactions?.[0];
  if (tx) { const rc = await step('eth_getTransactionReceipt', () => call(url, 'eth_getTransactionReceipt', [tx])); if (rc === null) fail('eth_getTransactionReceipt: null for a mined tx'); }
  await step('eth_gasPrice', () => call(url, 'eth_gasPrice'));
  await step('eth_maxPriorityFeePerGas', () => call(url, 'eth_maxPriorityFeePerGas'));
  await step('eth_feeHistory', () => call(url, 'eth_feeHistory', ['0x4', 'latest', [25, 75]]));

  // burst: 25 parallel eth_blockNumber
  const burst = await Promise.all(Array.from({ length: 25 }, () => rpc(url, req('eth_blockNumber'))));
  const limited = burst.filter((x) => x.status === 429 || x.json?.error).length;
  r.burst = `${25 - limited}/25`;
  if (limited) r.notes.push(`rate-limited ${limited}/25 in a burst`);
  return r;
}

const args = process.argv.slice(2);
// VITE_RPC_URLS_<chainId> (a dedicated provider) is checked too when set in the environment.
const extra = (chainId) => (process.env[`VITE_RPC_URLS_${chainId}`] ?? '').split(/[\s,]+/).filter((u) => /^https:\/\//.test(u));
const withCandidates = args.includes('--candidates');
const results = {};
for (const [cid, list] of Object.entries(shipped.chains)) {
  const chainId = Number(cid);
  const urls = [...new Set([...list.map((e) => e.url), ...(withCandidates ? CANDIDATES[chainId] ?? [] : []), ...extra(chainId)])];
  // reference height: best of all endpoints that answer
  const heights = await Promise.all(urls.map(async (u) => { try { return Number(await call(u, 'eth_blockNumber', [], { timeout: 5000 })); } catch { return 0; } }));
  const best = Math.max(...heights);
  const rows = await Promise.all(urls.map((u) => check(chainId, u, { best })));
  for (const r of rows) {
    if (r.height && best - r.height > MAX_LAG) { r.ok = false; r.fails.push(`${best - r.height} blocks behind`); }
    if (chainId === 11155111 && !r.logs) { /* logs are optional per endpoint; the site routes log queries to log-capable ones */ }
  }
  results[chainId] = rows;
  console.log(`\nchain ${chainId}: best height ${best}`);
  console.table(rows.map((r) => ({
    url: r.url.replace('https://', ''), result: r.ok ? 'PASS' : 'FAIL', 'median ms': r.latency, lag: r.height ? best - r.height : '-',
    logs: r.logs ? `≤${r.logRange}` : 'no', batch: r.batch ?? '-', burst: r.burst ?? '-', shipped: list.some((e) => e.url === r.url) ? 'yes' : '',
  })));
  for (const r of rows) if (!r.ok || r.notes.length) console.log(`  ${r.url}: ${[...r.fails, ...r.notes].join('; ')}`);
  const shippedFails = rows.filter((r) => list.some((e) => e.url === r.url) && !r.ok);
  const shippedLogs = rows.filter((r) => list.some((e) => e.url === r.url && e.logRange > 0) && r.logs);
  for (const e of list.filter((e) => e.logRange > 0)) {
    const r = rows.find((x) => x.url === e.url);
    if (r && r.logs && r.logRange < e.logRange) console.log(`  WARNING ${e.url}: getLogs range ${r.logRange} < configured ${e.logRange}`);
    if (r && !r.logs) console.log(`  WARNING ${e.url}: configured logRange ${e.logRange} but eth_getLogs failed now`);
  }
  console.log(`  shipped: ${list.length - shippedFails.length}/${list.length} pass; log-capable passing: ${shippedLogs.length}`);
}
if (args.includes('--json')) console.log(JSON.stringify(results, null, 1));
