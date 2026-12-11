#!/usr/bin/env node
// Checks that the browser-side Terminal renderer (src/generated/pq-terminal.js, synced from art/terminal) returns
// exactly the bytes of the deployed Renderer's tokenURI, for a spread of token records: sealed, revealed with a
// blockhash seed, revealed with the fallback seed (base traits), several levels, epochs and long ids. Read-only
// eth_call against the Renderer address in the bundled manifest.
//
// Usage: node scripts/check-renderer.mjs [chainId=11155111] [count=24]
import { readFileSync } from 'node:fs';
import { createPublicClient, http, keccak256, toHex } from 'viem';
import PQTerminal from '../src/generated/pq-terminal.js';

const chainId = Number(process.argv[2] ?? 11155111);
const count = Number(process.argv[3] ?? 24);
const m = JSON.parse(readFileSync(new URL(`../src/generated/deployments/${chainId}.json`, import.meta.url), 'utf8'));
const abi = JSON.parse(readFileSync(new URL('../public/abi/Renderer.json', import.meta.url), 'utf8'));
const eps = JSON.parse(readFileSync(new URL('../src/config/rpc-endpoints.json', import.meta.url), 'utf8')).chains[chainId];
const client = createPublicClient({ transport: http(eps[0].url, { timeout: 30_000 }) });

let bad = 0;
for (let i = 0; i < count; i++) {
  const seed = keccak256(toHex(`pq-render-check-${i}`));
  const kind = i % 3; // 0 sealed, 1 blockhash seed, 2 fallback seed
  const t = {
    tokenId: [1n, 2n, 1016n, 123456789n, 2n ** 64n - 1n, 10n ** 77n][i % 6],
    seed: kind === 0 ? '0x' + '0'.repeat(64) : seed,
    revealed: kind !== 0,
    fallbackSeed: kind === 2,
    level: [54, 57, 64, 86, 128, 256][(i >> 1) % 6],
    epoch: (i * 3) % 20,
    mintedAt: 1797026784n + BigInt(i * 61),
    mintBlock: 12318271n + BigInt(i),
  };
  const onchain = await client.readContract({ address: m.addresses.renderer, abi, functionName: 'tokenURI', args: [t], gas: 30_000_000n });
  const local = PQTerminal.tokenURI({ ...t, tokenId: t.tokenId.toString(), mintedAt: t.mintedAt.toString(), mintBlock: t.mintBlock.toString() });
  const same = onchain === local;
  if (!same) bad++;
  console.log(`${same ? 'equal ' : 'DIFFER'} id ${t.tokenId} ${['sealed', 'revealed', 'fallback'][kind]} level ${t.level} epoch ${t.epoch} (${onchain.length} chars)`);
}
console.log(bad ? `${bad} of ${count} differ` : `all ${count} byte-identical (renderer ${m.addresses.renderer})`);
process.exit(bad ? 1 : 0);
