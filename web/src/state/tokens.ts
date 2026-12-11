import { useQuery } from '@tanstack/react-query';
import { useConfig, useReadContracts } from 'wagmi';
import { getPublicClient } from 'wagmi/actions';
import type { Address, Hex } from 'viem';
import { useDeployment } from './deployment';
import { parseTokenUri, type TokenMetadata } from '../lib/metadata';
import { epochOf } from '../lib/math';

export interface TokenInfo {
  id: bigint;
  exists: boolean; // minted and not burned
  burned: boolean;
  owner?: Address;
  meta: TokenMetadata | null;
  seed?: Hex;
  revealed: boolean;
  fallbackSeed: boolean;
  revealStatus: number; // 0 too early, 1 revealable now, 2 revealed
  level: number;
  epoch: number;
  mintedAt: number;
  mintBlock: bigint;
}

const PER = 7;

/** Card data for a list of ids (one multicall). */
export function useTokens(ids: bigint[]) {
  const d = useDeployment();
  const c = { address: d.collection.address, abi: d.collection.abi, chainId: d.chainId } as const;
  const q = useReadContracts({
    allowFailure: true,
    contracts: ids.flatMap((id) => [
      { ...c, functionName: 'tokenURI' as const, args: [id] as const },
      { ...c, functionName: 'ownerOf' as const, args: [id] as const },
      { ...c, functionName: 'seedOf' as const, args: [id] as const },
      { ...c, functionName: 'revealStatus' as const, args: [id] as const },
      { ...c, functionName: 'levelOf' as const, args: [id] as const },
      { ...c, functionName: 'mintedAt' as const, args: [id] as const },
      { ...c, functionName: 'mintBlock' as const, args: [id] as const },
    ]),
    query: { enabled: ids.length > 0, refetchInterval: 24_000, staleTime: 10_000 },
  });
  const tokens: TokenInfo[] | undefined = q.data
    ? ids.map((id, i) => {
        const r = q.data.slice(i * PER, i * PER + PER);
        const ok = <T,>(x: { status: string; result?: unknown }) => (x.status === 'success' ? (x.result as T) : undefined);
        const uri = ok<string>(r[0]);
        const owner = ok<Address>(r[1]);
        const seed = ok<readonly [Hex, boolean, boolean]>(r[2]);
        const mintedAt = Number(ok<bigint>(r[5]) ?? 0n);
        return {
          id,
          exists: owner !== undefined,
          burned: owner === undefined && mintedAt > 0,
          owner,
          meta: uri ? parseTokenUri(uri) : null,
          seed: seed?.[0],
          revealed: seed?.[1] ?? false,
          fallbackSeed: seed?.[2] ?? false,
          revealStatus: Number(ok<number>(r[3]) ?? 0),
          level: Number(ok<number>(r[4]) ?? 0),
          epoch: epochOf(id),
          mintedAt,
          mintBlock: ok<bigint>(r[6]) ?? 0n,
        };
      })
    : undefined;
  return { tokens, error: q.error, isLoading: q.isLoading, refetch: q.refetch };
}

/** Ids owned by `owner`, found by reading ownerOf for every minted id (no log scanning, works on any RPC). */
export function useOwnedIds(owner: Address | undefined, totalMinted: bigint | undefined) {
  const d = useDeployment();
  const config = useConfig();
  return useQuery({
    queryKey: ['owned', d.chainId, d.collection.address, owner, totalMinted?.toString()],
    enabled: !!owner && totalMinted !== undefined,
    staleTime: 15_000,
    queryFn: async () => {
      const pc = getPublicClient(config, { chainId: d.chainId });
      if (!pc || !owner || totalMinted === undefined) return [];
      const out: bigint[] = [];
      const CHUNK = 400n;
      for (let start = 1n; start <= totalMinted; start += CHUNK) {
        const ids: bigint[] = [];
        for (let id = start; id < start + CHUNK && id <= totalMinted; id++) ids.push(id);
        const res = await pc.multicall({
          allowFailure: true,
          contracts: ids.map((id) => ({ address: d.collection.address, abi: d.collection.abi, functionName: 'ownerOf' as const, args: [id] as const })),
        });
        res.forEach((r, i) => {
          if (r.status === 'success' && (r.result as string).toLowerCase() === owner.toLowerCase()) out.push(ids[i]);
        });
      }
      return out;
    },
  });
}

/** Extra per-token money data: claimable rent, burn reward, burn gates. */
export function useTokenMoney(ids: bigint[]) {
  const d = useDeployment();
  const c = { address: d.collection.address, abi: d.collection.abi, chainId: d.chainId } as const;
  const q = useReadContracts({
    allowFailure: true,
    contracts: ids.flatMap((id) => [
      { ...c, functionName: 'claimable' as const, args: [id] as const },
      { ...c, functionName: 'burnReward' as const, args: [id] as const },
      { ...c, functionName: 'canBurn' as const, args: [id] as const },
    ]),
    query: { enabled: ids.length > 0, refetchInterval: 12_000 },
  });
  const map = new Map<string, { claimable: bigint; burnReward: bigint; canBurn: boolean; hasNext: boolean; readyAt: number }>();
  if (q.data)
    ids.forEach((id, i) => {
      const r = q.data.slice(i * 3, i * 3 + 3);
      const cb = r[2].status === 'success' ? (r[2].result as readonly [boolean, boolean, bigint]) : undefined;
      map.set(id.toString(), {
        claimable: r[0].status === 'success' ? (r[0].result as bigint) : 0n,
        burnReward: r[1].status === 'success' ? (r[1].result as bigint) : 0n,
        canBurn: cb?.[0] ?? false,
        hasNext: cb?.[1] ?? false,
        readyAt: Number(cb?.[2] ?? 0n),
      });
    });
  return { map, refetch: q.refetch, isLoading: q.isLoading, error: q.error };
}
