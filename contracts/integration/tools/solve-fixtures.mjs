#!/usr/bin/env node
// Solves real locks for the integration tests with the project's own miner library (miner/src, read-only use:
// curve search, Pollard rho in wasm workers, final check with the miner's mirror of the contract).
//
//   node tools/solve-fixtures.mjs --chain-id 1 --collection 0x9830...1545 --count 1100 --out fixtures/locks-1.json
//
// Lock j (0-based) is meant for token id j + 1. Its level is the lowest one the contract accepts for that id
// when START_BITS = LAUNCH_BITS = 40 and the idle relief is complete (floor - 2 bits, never below 40):
//   ids 1-24 -> 40, 25-56 -> 42, 57-120 -> 44, 121-248 -> 46, 249-504 -> 48, 505-1016 -> 50, 1017-2040 -> 52.
// The miner is MINERS[j % 8] and the serial is j / 8, so every (miner, serial) pair is used once.
// A lock is bound to (chain id, collection, miner, level, serial, counter), not to a token id: any fixture
// whose level is high enough can be used for any mint by its miner.
//
// The file is resumable: an existing output with the same header is extended, not recomputed.
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { MinerClient, MemoryStorage } from '../../../miner/src/index.js';
import { keccak256 } from '../../../miner/src/keccak.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]]);
  return acc;
}, []));
const chainId = Number(args['chain-id'] ?? 1);
const collection = (args.collection ?? '').toLowerCase();
const count = Number(args.count ?? 1100);
const out = args.out ?? `fixtures/locks-${chainId}.json`;
if (!/^0x[0-9a-f]{40}$/.test(collection)) throw new Error('--collection 0x... is required');

const toHex = (bytes) => '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
/** Test miners: the last 20 bytes of keccak256("pquantum.integration.miner.<i>"). Nobody holds their keys. */
export const MINERS = Array.from({ length: 8 }, (_, i) =>
  toHex(keccak256(new TextEncoder().encode(`pquantum.integration.miner.${i}`)).subarray(12)));

const epochOf = (id) => (id + 7).toString(2).length - 4;
const levelFor = (id) => 40 + 2 * Math.max(epochOf(id) - 1, 0);

const header = { format: 'integration-lock-fixtures', chainId, collection, miners: MINERS };
let done = [];
if (existsSync(out)) {
  const old = JSON.parse(readFileSync(out, 'utf8'));
  if (old.chainId === chainId && old.collection === collection && JSON.stringify(old.miners) === JSON.stringify(MINERS)) {
    done = old.level.map((level, j) => ({
      level, miner: old.miner[j], serial: old.serial[j], counter: old.counter[j], n: old.n[j], k: old.k[j],
      commit: old.commit[j],
    }));
    console.log(`resuming: ${done.length} locks already in ${out}`);
  }
}

function save() {
  const body = {
    ...header, count: done.length,
    level: done.map((v) => v.level), miner: done.map((v) => v.miner), serial: done.map((v) => v.serial),
    counter: done.map((v) => v.counter), n: done.map((v) => v.n), k: done.map((v) => v.k),
    commit: done.map((v) => v.commit),
  };
  writeFileSync(out + '.tmp', JSON.stringify(body) + '\n');
  renameSync(out + '.tmp', out);
}

const threads = Math.max(2, availableParallelism() - 1);
const client = new MinerClient({ storage: new MemoryStorage(), engine: 'wasm', threads, searchThreads: 4, concurrency: 1 });
await client.init();
const solve = (params) => new Promise((resolve, reject) => {
  let jobId = null;
  const offSolved = client.on('solved', (e) => { if (e.jobId === jobId) { offSolved(); resolve(e.solution); } });
  client.on('error', (e) => { if (e.jobId === jobId) reject(new Error(String(e.error))); });
  client.addJob(params).then((job) => { jobId = job.id; }, reject);
});

const t0 = Date.now();
for (let j = done.length; j < count; j++) {
  const level = levelFor(j + 1);
  const miner = MINERS[j % MINERS.length];
  const serial = Math.floor(j / MINERS.length);
  const s = await solve({ chainId, collection, miner, level, serial: BigInt(serial) });
  if (Number(s.counter) > Number.MAX_SAFE_INTEGER) throw new Error('counter too large for JSON');
  done.push({ level, miner, serial, counter: Number(s.counter), n: s.n, k: s.k, commit: s.commit });
  await client.remove(s.jobId).catch(() => {});
  await client.removeSolution(s.id).catch(() => {});
  if ((j + 1) % 20 === 0 || j + 1 === count) {
    save();
    console.log(`${j + 1}/${count}  level ${level}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}
save();
await client.close();
console.log(`wrote ${out}: ${done.length} locks for chain ${chainId}, collection ${collection}`);
process.exit(0);
