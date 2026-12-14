// Per-token data, fetched only for what is on screen.
//
// Records (owner, seed, reveal status, level, mint time and block: six cheap views per token) are batched: every
// record requested within one frame goes out as one Multicall3 eth_call (up to 16 tokens = 96 calls). Revealed
// records are cached in IndexedDB and shown at once on the next visit; their art can never change.
//
// tokenURI is a large call (up to ~1.6M gas, ~10 kB): it is fetched one visible token at a time in batches of four,
// only for tokens that stay on screen, and cached in IndexedDB once the token is revealed. Until it arrives, the card
// shows the image the reference renderer (art/terminal) computes in this browser from the record: the contract's
// tokenURI is byte-identical to it (SPEC 16, 739 test vectors; checked on Sepolia tokens 1 and 2), and the NFT page
// compares the two for every token it shows.

import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { Address, Hex } from 'viem';
import { useDeployment } from './deployment';
import { poolFor } from '../web3/config';
import { multicall, val, type ViewCall } from '../web3/multicall';
import { idbGetMany, idbSetMany } from '../lib/persist';
import { epochOf } from '../lib/math';
import type { Deployment } from '../config/deployments';
import { tierOfSeed } from '../lib/tier';

export interface TokenRecord {
  id: bigint;
  exists: boolean; // minted and not burned
  burned: boolean;
  owner?: Address;
  seed?: Hex;
  revealed: boolean;
  fallbackSeed: boolean;
  revealStatus: number; // 0 too early, 1 revealable now, 2 revealed
  level: number;
  epoch: number;
  mintedAt: number;
  mintBlock: bigint;
}

const recKey = (d: Deployment, id: bigint) => `rec:${d.chainId}:${d.collection.address.toLowerCase()}:${id}`;
const uriKey = (d: Deployment, id: bigint) => `uri:${d.chainId}:${d.collection.address.toLowerCase()}:${id}`;

// ---------------------------------------------------------------- frame batcher
function batcher<T>(run: (ids: bigint[]) => Promise<Map<string, T>>, max: number) {
  let queue: { id: bigint; resolve: (v: T | undefined) => void; reject: (e: unknown) => void }[] = [];
  let scheduled = false;
  const flush = async () => {
    scheduled = false;
    const q = queue;
    queue = [];
    for (let i = 0; i < q.length; i += max) {
      const part = q.slice(i, i + max);
      const ids = [...new Set(part.map((x) => x.id))];
      run(ids).then(
        (m) => part.forEach((x) => x.resolve(m.get(x.id.toString()))),
        (e) => part.forEach((x) => x.reject(e)),
      );
    }
  };
  return (id: bigint) =>
    new Promise<T | undefined>((resolve, reject) => {
      queue.push({ id, resolve, reject });
      if (!scheduled) {
        scheduled = true;
        setTimeout(flush, 16);
      }
    });
}

const recordLoaders = new Map<string, (id: bigint) => Promise<TokenRecord | undefined>>();
function recordLoader(d: Deployment) {
  const k = `${d.chainId}:${d.collection.address}`;
  let l = recordLoaders.get(k);
  if (!l) {
    l = batcher<TokenRecord>(async (ids) => {
      const c = { address: d.collection.address, abi: d.collection.abi };
      const calls: ViewCall[] = ids.flatMap((id) => [
        { ...c, functionName: 'ownerOf', args: [id] },
        { ...c, functionName: 'seedOf', args: [id] },
        { ...c, functionName: 'revealStatus', args: [id] },
        { ...c, functionName: 'levelOf', args: [id] },
        { ...c, functionName: 'mintedAt', args: [id] },
        { ...c, functionName: 'mintBlock', args: [id] },
      ]);
      const { results } = await multicall(poolFor(d.chainId), calls);
      const out = new Map<string, TokenRecord>();
      const save: [string, unknown][] = [];
      ids.forEach((id, i) => {
        const r = results.slice(i * 6, i * 6 + 6);
        const owner = val<Address | undefined>(r[0], undefined);
        const seed = val<readonly [Hex, boolean, boolean] | undefined>(r[1], undefined);
        const mintedAt = Number(val(r[4], 0n));
        const rec: TokenRecord = {
          id,
          exists: owner !== undefined,
          burned: owner === undefined && mintedAt > 0,
          owner,
          seed: seed?.[0],
          revealed: seed?.[1] ?? false,
          fallbackSeed: seed?.[2] ?? false,
          revealStatus: Number(val(r[2], 0)),
          level: Number(val(r[3], 0)),
          epoch: epochOf(id),
          mintedAt,
          mintBlock: val(r[5], 0n),
        };
        out.set(id.toString(), rec);
        if (rec.revealed && rec.mintedAt > 0) save.push([recKey(d, id), rec]);
      });
      void idbSetMany(save);
      return out;
    }, 16);
    recordLoaders.set(k, l);
  }
  return l;
}

export const recordQueryKey = (d: Deployment, id: bigint) => ['record', d.chainId, d.collection.address, id.toString()] as const;

export function recordQuery(d: Deployment, id: bigint, live = false) {
  return {
    queryKey: recordQueryKey(d, id),
    queryFn: async () => {
      const r = await recordLoader(d)(id);
      if (!r) throw new Error(`no record for ${id}`);
      return r;
    },
    staleTime: live ? 10_000 : 60_000,
    refetchInterval: live ? 24_000 : (false as const),
  };
}

/** Cached revealed records from IndexedDB, put into the query cache so cards render before any request. */
export async function warmRecords(qc: QueryClient, d: Deployment, ids: bigint[]) {
  const missing = ids.filter((id) => qc.getQueryData(recordQueryKey(d, id)) === undefined);
  if (!missing.length) return;
  const got = await idbGetMany<TokenRecord>(missing.map((id) => recKey(d, id)));
  got.forEach((rec, i) => {
    if (rec && qc.getQueryData(recordQueryKey(d, missing[i])) === undefined) {
      // counts as stale (updatedAt 0): shown at once, refreshed in the background for burn/owner changes
      qc.setQueryData(recordQueryKey(d, missing[i]), rec, { updatedAt: 0 });
    }
  });
}

export function useRecord(id: bigint | null, opts: { live?: boolean; enabled?: boolean } = {}) {
  const d = useDeployment();
  return useQuery({ ...recordQuery(d, id ?? 0n, opts.live), enabled: id !== null && id > 0n && opts.enabled !== false });
}

// ---------------------------------------------------------------- tokenURI
const uriLoaders = new Map<string, (id: bigint) => Promise<string | null | undefined>>();
function uriLoader(d: Deployment) {
  const k = `${d.chainId}:${d.collection.address}`;
  let l = uriLoaders.get(k);
  if (!l) {
    l = batcher<string | null>(async (ids) => {
      const cached = await idbGetMany<string>(ids.map((id) => uriKey(d, id)));
      const out = new Map<string, string | null>();
      const need: bigint[] = [];
      ids.forEach((id, i) => (cached[i] ? out.set(id.toString(), cached[i]!) : need.push(id)));
      if (need.length) {
        const c = { address: d.collection.address, abi: d.collection.abi };
        const { results } = await multicall(
          poolFor(d.chainId),
          need.flatMap((id) => [
            { ...c, functionName: 'tokenURI', args: [id] },
            { ...c, functionName: 'seedOf', args: [id] },
          ]),
          { timeoutMs: 12_000 },
        );
        const save: [string, unknown][] = [];
        need.forEach((id, i) => {
          const uri = val<string | null>(results[i * 2], null);
          const seed = val<readonly [Hex, boolean, boolean] | undefined>(results[i * 2 + 1], undefined);
          out.set(id.toString(), uri);
          if (uri && seed?.[1]) save.push([uriKey(d, id), uri]); // revealed art never changes
        });
        void idbSetMany(save);
      }
      return out;
    }, 4);
    uriLoaders.set(k, l);
  }
  return l;
}

/** The contract's tokenURI (null for a burned token). Cached forever once revealed. */
export function useTokenUri(id: bigint | null, enabled = true) {
  const d = useDeployment();
  return useQuery({
    queryKey: ['tokenURI', d.chainId, d.collection.address, id?.toString()],
    queryFn: async () => (await uriLoader(d)(id!)) ?? null,
    enabled: enabled && id !== null && id > 0n,
    staleTime: 60_000, // a refetch of a revealed token is an IndexedDB hit, not a request
    gcTime: 10 * 60_000,
  });
}

// ---------------------------------------------------------------- rent, burn reward, burn gates
export interface TokenMoney {
  claimable: bigint;
  burnReward: bigint;
  canBurn: boolean;
  hasNext: boolean;
  readyAt: number;
}

export const moneyKey = (d: Deployment, ids: bigint[]) => ['money', d.chainId, d.collection.address, ids.map(String).join(',')] as const;

export function useTokenMoney(ids: bigint[]) {
  const d = useDeployment();
  const q = useQuery({
    queryKey: moneyKey(d, ids),
    enabled: ids.length > 0,
    refetchInterval: 24_000,
    staleTime: 10_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const c = { address: d.collection.address, abi: d.collection.abi };
      const { results } = await multicall(
        poolFor(d.chainId),
        ids.flatMap((id) => [
          { ...c, functionName: 'claimable', args: [id] },
          { ...c, functionName: 'burnReward', args: [id] },
          { ...c, functionName: 'canBurn', args: [id] },
        ]),
      );
      const map = new Map<string, TokenMoney>();
      ids.forEach((id, i) => {
        const r = results.slice(i * 3, i * 3 + 3);
        const cb = val<readonly [boolean, boolean, bigint] | undefined>(r[2], undefined);
        map.set(id.toString(), { claimable: val(r[0], 0n), burnReward: val(r[1], 0n), canBurn: cb?.[0] ?? false, hasNext: cb?.[1] ?? false, readyAt: Number(cb?.[2] ?? 0n) });
      });
      return map;
    },
  });
  return { map: q.data ?? new Map<string, TokenMoney>(), refetch: q.refetch, isLoading: q.isLoading, error: q.error, key: moneyKey(d, ids) };
}

/** Unclaimed rent inside every NFT 1..total (id -> wei), in batched reads. Burned and not yet earning NFTs read 0. */
export function useAllInside(total: bigint | undefined, enabled = true) {
  const d = useDeployment();
  return useQuery({
    queryKey: ['inside', d.chainId, d.collection.address, (total ?? 0n).toString()] as const,
    enabled: enabled && total !== undefined && total > 0n,
    refetchInterval: 60_000,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const c = { address: d.collection.address, abi: d.collection.abi };
      const ids: bigint[] = [];
      for (let id = 1n; id <= total!; id++) ids.push(id);
      const { results } = await multicall(poolFor(d.chainId), ids.map((id) => ({ ...c, functionName: 'claimable', args: [id] })));
      const map = new Map<string, bigint>();
      ids.forEach((id, i) => map.set(id.toString(), val(results[i], 0n)));
      return map;
    },
  });
}

/** Tier of every revealed NFT 1..total (id -> 0..5), from its seed. Sealed, fallback-seed and burned NFTs are left out. */
export function useAllTiers(total: bigint | undefined, enabled = true) {
  const d = useDeployment();
  return useQuery({
    queryKey: ['tiers', d.chainId, d.collection.address, (total ?? 0n).toString()] as const,
    enabled: enabled && total !== undefined && total > 0n,
    refetchInterval: 120_000,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const c = { address: d.collection.address, abi: d.collection.abi };
      const ids: bigint[] = [];
      for (let id = 1n; id <= total!; id++) ids.push(id);
      const { results } = await multicall(poolFor(d.chainId), ids.flatMap((id) => [{ ...c, functionName: 'seedOf', args: [id] }, { ...c, functionName: 'ownerOf', args: [id] }]));
      const map = new Map<string, number>();
      ids.forEach((id, i) => {
        const s = val<readonly [Hex, boolean, boolean] | undefined>(results[2 * i], undefined);
        if (s && s[1] && !s[2] && results[2 * i + 1].ok) map.set(id.toString(), tierOfSeed(s[0]));
      });
      return map;
    },
  });
}
