// Shared helpers of the end-to-end tools in this directory (e2e_live.mjs, e2e_gate.mjs, e2e_pool.mjs) and of
// web/e2e/. Nothing here reads a key or an .env file; nothing here sends anything by itself.
//
// viem is taken from web/node_modules (the repository has no other copy) and the miner from miner/src, both
// unchanged. Run `npm install` in web/ first.
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repo = join(here, '..', '..', '..');

const esm = (...p) => pathToFileURL(join(repo, 'web', 'node_modules', ...p)).href;
export const viem = await import(esm('viem', '_esm', 'index.js'));
export const viemAccounts = await import(esm('viem', '_esm', 'accounts', 'index.js'));
export const miner = await import(pathToFileURL(join(repo, 'miner', 'src', 'index.js')).href);

export const abiOf = (name) => JSON.parse(readFileSync(join(repo, 'contracts', 'integration', 'abi', `${name}.json`), 'utf8'));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------- SPEC constants
export const K = {
  EPOCH0: 8n,
  PRICE_STEP: 20_000_000_000_000n,
  RENT_STEP: 14_000_000_000_000n,
  HOOK_STEP: 6_000_000_000_000n,
  DEAD_TO_HOOK_BPS: 3000n,
  ACC_SCALE: 10n ** 18n,
  BURN_BASE: 1000n * 10n ** 18n,
  BURN_DELAY: 600,
  MINT_STEP: 60,
  LEVEL_UNIT: 240,
  PROJECT_BPS: 2500n,
  Q96: 1n << 96n,
};

// ------------------------------------------------------------------------------------------- SPEC 10, 11.2, 12
const bitLength = (x) => (x <= 0n ? 0 : x.toString(2).length);
export const epochOf = (id) => (id >= 1n ? bitLength(id + 7n) - 4 : 0);
export const epochSize = (e) => 8n << BigInt(e);
export const createdBefore = (e) => 8n * ((1n << BigInt(e)) - 1n);
export const priceOf = (id, priceEpoch0) => (epochOf(id) === 0 ? priceEpoch0 : K.PRICE_STEP * createdBefore(epochOf(id)));

/** SPEC 11.2 for the mint of `id` on the state before it. Returns what the mint must do. */
export function splitAtMint({ id, priceEpoch0, accPerToken, liveEligible, burnedInPrevEpoch }) {
  const e = epochOf(id);
  const price = priceOf(id, priceEpoch0);
  if (e === 0) return { e, price, toHook: price, acc: accPerToken, live: liveEligible, joined: null };
  const N = createdBefore(e);
  let live = liveEligible;
  let joined = null;
  if (id === N + 1n) {
    live += epochSize(e - 1) - burnedInPrevEpoch;
    joined = { epoch: e - 1, joinAcc: accPerToken, liveEligible: live };
  }
  if (live === 0n) return { e, price, toHook: price, acc: accPerToken, live, joined };
  const dead = N - live;
  const deadCut = (K.RENT_STEP * dead * K.DEAD_TO_HOOK_BPS) / 10000n;
  const toLive = K.RENT_STEP * N - deadCut;
  return { e, price, toHook: K.HOOK_STEP * N + deadCut, acc: accPerToken + (toLive * K.ACC_SCALE) / live, live, joined, toLive };
}

/** SPEC 12. */
export function burnRewardAt(id, minted) {
  const n = epochOf(minted);
  const ei = epochOf(id);
  if (ei > n) return 0n;
  const r = n - ei;
  if (r === 0) return K.BURN_BASE;
  if (r - 1 >= 256) return 0n;
  const i = epochSize(n) - 1n;
  let a = minted - createdBefore(n) - 1n;
  if (a < 0n) a = 0n;
  if (a > i) a = i;
  return ((K.BURN_BASE >> BigInt(r - 1)) * (2n * i - a)) / (2n * i);
}

/** SPEC 15.5. */
export function feeAt(ts, tradingSince, feeBps = 500, decayStartBps = 5000, window = 60) {
  if (tradingSince === 0 || ts >= tradingSince + window) return feeBps;
  if (ts <= tradingSince) return decayStartBps;
  return feeBps + Math.floor(((decayStartBps - feeBps) * (tradingSince + window - ts)) / window);
}

// ------------------------------------------------------------------------------------------- miner
/** A solver on the project's miner (wasm workers). solve({chainId, collection, miner, level, serial}) -> solution. */
export async function makeSolver({ threads = Math.max(2, availableParallelism() - 1) } = {}) {
  const client = new miner.MinerClient({ storage: new miner.MemoryStorage(), engine: 'wasm', threads, searchThreads: Math.min(4, threads), concurrency: 1 });
  await client.init();
  const waiting = new Map();
  client.on('solved', (e) => { const w = waiting.get(e.jobId); if (w) { waiting.delete(e.jobId); w.resolve(e.solution); } });
  client.on('error', (e) => { const w = waiting.get(e.jobId); if (w) { waiting.delete(e.jobId); w.reject(new Error(String(e.error))); } });
  return {
    threads,
    async solve(params) {
      const p = { ...params, collection: params.collection.toLowerCase(), miner: params.miner.toLowerCase(), serial: BigInt(params.serial) };
      const id = miner.jobIdOf ? miner.jobIdOf(p) : null;
      const t0 = Date.now();
      const s = await new Promise((resolve, reject) => {
        client.addJob(p).then((job) => {
          if (job.status === 'solved' && job.solutionId) return resolve(client.getSolution(job.solutionId));
          waiting.set(job.id ?? id, { resolve, reject });
        }, reject);
      });
      await client.remove(s.jobId ?? `${p.chainId}:${p.collection}:${p.miner}:${p.level}:${p.serial}`).catch(() => {});
      await client.removeSolution(s.id).catch(() => {});
      return { ...s, solveMs: Date.now() - t0 };
    },
    close: () => client.close(),
  };
}

export const mintArgs = (s) => [Number(s.level), BigInt(s.serial), BigInt(s.counter), BigInt(s.n), BigInt(s.k)];

// ------------------------------------------------------------------------------------------- Terminal art (JS reference)
/** art/terminal/generator.js with its data files, evaluated the way web/scripts/sync.mjs wraps it. */
export function loadTerminal() {
  const art = join(repo, 'art', 'terminal');
  const traits = readFileSync(join(art, 'data', 'traits.js'), 'utf8');
  const primes = readFileSync(join(art, 'data', 'primes.js'), 'utf8');
  let generator = readFileSync(join(art, 'generator.js'), 'utf8');
  const tail = '})(typeof window !== "undefined" ? window : this);';
  if (!generator.includes(tail)) throw new Error('art/terminal/generator.js: unexpected wrapper');
  generator = generator.replace(tail, '})(__root);');
  // eslint-disable-next-line no-new-func
  return new Function(`const module = undefined, require = undefined;\n${traits}\n${primes}\nconst __root = { PQ_TRAITS, PQ_PRIMES };\n${generator}\nreturn __root.PQTerminal;`)();
}

/** Decodes a data:application/json;base64 tokenURI; throws when it is not one. */
export function decodeTokenUri(uri) {
  const m = /^data:application\/json;base64,([A-Za-z0-9+/=]+)$/.exec(uri);
  if (!m) throw new Error('tokenURI is not a base64 JSON data URI');
  const meta = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
  const im = /^data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)$/.exec(meta.image ?? '');
  if (!im) throw new Error('metadata image is not a base64 SVG data URI');
  const svg = Buffer.from(im[1], 'base64').toString('utf8');
  if (!svg.startsWith('<svg')) throw new Error('image does not start with <svg');
  return { meta, svg };
}

// ------------------------------------------------------------------------------------------- reporting
export const fmtEth = (wei) => {
  const neg = wei < 0n;
  const v = neg ? -wei : wei;
  const s = (v % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${v / 10n ** 18n}${s ? '.' + s : ''}`;
};
export const short = (h) => (h && h.length > 20 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h ?? '');

export class Report {
  constructor() { this.rows = []; this.failed = 0; this.spentWei = 0n; this.txs = []; }
  check(step, name, ok, detail = '') {
    this.rows.push({ step, name, ok: ok === null ? 'SKIP' : ok ? 'PASS' : 'FAIL', detail: String(detail) });
    if (ok === false) this.failed++;
    return ok;
  }
  eq(step, name, got, want) { return this.check(step, name, got === want, got === want ? String(got) : `got ${got}, want ${want}`); }
  tx(step, hash, gasUsed, estimate, feeWei, valueWei = 0n) { this.txs.push({ step, hash, gasUsed, estimate, feeWei, valueWei }); this.spentWei += feeWei + valueWei; }
  print(log = console.log) {
    const w = Math.max(...this.rows.map((r) => r.step.length), 4);
    const n = Math.max(...this.rows.map((r) => r.name.length), 5);
    log('');
    log(`${'step'.padEnd(w)}  ${'check'.padEnd(n)}  result  detail`);
    for (const r of this.rows) log(`${r.step.padEnd(w)}  ${r.name.padEnd(n)}  ${r.ok.padEnd(6)}  ${r.detail.slice(0, 110)}`);
    if (this.txs.length) {
      log('');
      log(`${'transaction'.padEnd(w)}  ${'hash'.padEnd(66)}  ${'gas used'.padStart(9)}  ${'estimate'.padStart(9)}  fee ETH / value ETH`);
      for (const t of this.txs) log(`${t.step.padEnd(w)}  ${t.hash.padEnd(66)}  ${String(t.gasUsed).padStart(9)}  ${String(t.estimate ?? '').padStart(9)}  ${fmtEth(t.feeWei)} / ${fmtEth(t.valueWei)}`);
    }
    const pass = this.rows.filter((r) => r.ok === 'PASS').length;
    const skip = this.rows.filter((r) => r.ok === 'SKIP').length;
    log('');
    log(`${pass} passed, ${this.failed} failed, ${skip} skipped; ${this.txs.length} transactions; total ETH spent (value + fees) ${fmtEth(this.spentWei)}`);
  }
}

// ------------------------------------------------------------------------------------------- anvil only
export const ANVIL_KEYS = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba',
  '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
  '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356',
  '0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97',
  '0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6',
]; // the published keys of `anvil` (mnemonic "test test ... junk"); worthless on every real network

/** Raw JSON-RPC, for the anvil_* / evm_* methods. */
export async function rpc(url, method, params = []) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(`${method}: ${j.error.message}`), { code: j.error.code, data: j.error.data });
  return j.result;
}
export const ANVIL_ADDRESSES = ANVIL_KEYS.map((k) => viemAccounts.privateKeyToAccount(k).address);
if (ANVIL_ADDRESSES[0] !== '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' || ANVIL_ADDRESSES[1] !== '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' || ANVIL_ADDRESSES[9] !== '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720') throw new Error('e2e_common: the anvil key list is wrong');
