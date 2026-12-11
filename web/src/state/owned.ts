// "My NFTs": which token ids an address owns, without an enumerable contract and without reading every owner on
// every visit.
//
// 1. balanceOf(owner). Zero: done (one call; most visitors).
// 2. Transfer(to = owner) logs from the last scanned block (IndexedDB, per address) to the head, in ranges each
//    endpoint is known to accept (rpc-endpoints.json logRange; only log-capable endpoints get log queries, and the
//    range steps down on failure). The first scan starts at the deployment block.
// 3. Every candidate id from the logs is checked with ownerOf (Multicall3, 100 per call): the answer is the ids whose
//    owner is this address right now.
// 4. If that count is below balanceOf (an endpoint dropped logs, or logs are not available) or reading every owner is
//    cheaper than the remaining log ranges, fall back to ownerOf over every minted id, 100 per call.
// Results are cached (ids + scanned block) so a return visit costs balanceOf + logs for the new blocks + one ownerOf
// batch for the candidates.

import { useQuery } from '@tanstack/react-query';
import { pad, type Address, type Hex } from 'viem';
import { useDeployment } from './deployment';
import { poolFor } from '../web3/config';
import { multicall, val } from '../web3/multicall';
import { AllEndpointsFailedError } from '../web3/rpcPool';
import { idbGet, idbSet } from '../lib/persist';
import { chooseStrategy, chunks, rangeLadder } from '../lib/ownedPlan';
import type { Deployment } from '../config/deployments';

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
interface Cache { scannedTo: number; candidates: string[] }
const cacheKey = (d: Deployment, owner: Address) => `owned:${d.chainId}:${d.collection.address.toLowerCase()}:${owner.toLowerCase()}`;

async function ownersOf(d: Deployment, ids: bigint[]): Promise<(Address | undefined)[]> {
  if (!ids.length) return [];
  const c = { address: d.collection.address, abi: d.collection.abi };
  const { results } = await multicall(poolFor(d.chainId), ids.map((id) => ({ ...c, functionName: 'ownerOf', args: [id] })));
  return results.map((r) => val<Address | undefined>(r, undefined));
}

async function scanAll(d: Deployment, owner: Address, totalMinted: bigint): Promise<bigint[]> {
  const ids: bigint[] = [];
  for (let id = 1n; id <= totalMinted; id++) ids.push(id);
  const owners = await ownersOf(d, ids);
  return ids.filter((_, i) => owners[i]?.toLowerCase() === owner.toLowerCase());
}

export async function discoverOwned(d: Deployment, owner: Address, onProgress?: (p: { scannedTo: number; head: number }) => void): Promise<bigint[]> {
  const pool = poolFor(d.chainId);
  const c = { address: d.collection.address, abi: d.collection.abi };
  const head0 = await multicall(pool, [
    { ...c, functionName: 'balanceOf', args: [owner] },
    { ...c, functionName: 'totalMinted' },
  ]);
  const balance = val(head0.results[0], 0n);
  const totalMinted = val(head0.results[1], 0n);
  const head = Number(head0.blockNumber);
  if (balance === 0n) return [];

  const cache = (await idbGet<Cache>(cacheKey(d, owner))) ?? { scannedTo: d.manifest.fromBlock - 1, candidates: [] };
  const ladder = rangeLadder(pool.endpoints.filter((e) => !e.dead).map((e) => e.logRange));
  const from = cache.scannedTo + 1;
  const candidates = new Set(cache.candidates);
  let usedLogs = false;

  if (chooseStrategy({ totalMinted, from, head, maxLogRange: ladder[0] ?? 0 }) === 'logs') {
    usedLogs = true;
    let step = 0;
    let at = from;
    const topic = pad(owner.toLowerCase() as Hex, { size: 32 });
    while (at <= head && step < ladder.length) {
      const range = ladder[step];
      const [a, b] = chunks(at, head, range)[0];
      try {
        const logs = (await pool.request(
          { method: 'eth_getLogs', params: [{ address: d.collection.address, topics: [TRANSFER, null, topic], fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}` }] },
          { only: (e) => e.logRange >= range, timeoutMs: 10_000 },
        )) as { topics?: Hex[] }[];
        if (!Array.isArray(logs)) throw new Error('malformed eth_getLogs result');
        for (const l of logs) if (l.topics?.[3]) candidates.add(BigInt(l.topics[3]).toString());
        at = b + 1;
        await idbSet(cacheKey(d, owner), { scannedTo: b, candidates: [...candidates] });
        onProgress?.({ scannedTo: b, head });
      } catch (e) {
        if (!(e instanceof AllEndpointsFailedError)) throw e;
        step++; // smaller range, on more endpoints
      }
    }
    if (at <= head) usedLogs = false; // could not finish with logs
  }

  if (usedLogs) {
    const ids = [...candidates].map(BigInt).filter((id) => id > 0n && id <= totalMinted).sort((x, y) => (x < y ? -1 : 1));
    const owners = await ownersOf(d, ids);
    const owned = ids.filter((_, i) => owners[i]?.toLowerCase() === owner.toLowerCase());
    if (BigInt(owned.length) >= balance) return owned;
    // fewer than balanceOf: the logs were incomplete; read every owner (authoritative)
  }
  const owned = await scanAll(d, owner, totalMinted);
  await idbSet(cacheKey(d, owner), { scannedTo: head, candidates: owned.map(String) });
  return owned;
}

export const ownedKey = (d: Deployment, owner: Address | undefined) => ['owned', d.chainId, d.collection.address, owner?.toLowerCase()] as const;

export function useOwnedIds(owner: Address | undefined) {
  const d = useDeployment();
  return useQuery({
    queryKey: ownedKey(d, owner),
    enabled: !!owner,
    staleTime: 30_000,
    refetchInterval: 60_000,
    placeholderData: (prev) => prev,
    queryFn: () => discoverOwned(d, owner!),
  });
}
