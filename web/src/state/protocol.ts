// Live protocol state: ONE eth_call (Multicall3) every 12 s (one slot) for the collection, the hook, the token, the
// pool and the block number/timestamp, shared by every component through the query cache and paused while the tab
// is hidden. The last answer is kept in localStorage, so a reload shows the last known values at once (marked as
// "updating") while the first read is in flight. Derived numbers that move every second (the level decays by
// itself) are computed client-side from levelState() with the mirrored controller in lib/math.ts, and checked
// against the contract's own currentLevel() at each read.

import { useQuery } from '@tanstack/react-query';
import { parseAbi } from 'viem';
import { useDeployment } from './deployment';
import { useNow } from './clock';
import { poolFor } from '../web3/config';
import { multicall, val, type ViewCall } from '../web3/multicall';
import { loadLocal, saveLocal } from '../lib/persist';
import type { Deployment } from '../config/deployments';
import * as M from '../lib/math';

export const stateViewAbi = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)',
]);

export interface ProtocolState {
  totalMinted: bigint;
  totalBurned: bigint;
  storedLevel: number;
  lastMintTime: number;
  lastMintBlock: bigint;
  startBits: number;
  launchBits: number;
  mintStart: number;
  mintPrice: bigint;
  currentLevelAtRead: number;
  requiredBitsAtRead: number;
  liveEligible: bigint;
  revealCursor: bigint;
  hookDue: bigint;
  launched: boolean;
  tradingSince: number;
  launchReserve: bigint;
  queue: bigint;
  projectDue: bigint;
  currentFeeAtRead: number;
  capNow: bigint;
  launchLiquidity: bigint;
  launchEthUsed: bigint;
  totals: { funded: bigint; fees: bigint; spentOnBuyback: bigint; tokenBurned: bigint; projectPaid: bigint };
  tokenSupply: bigint;
  launchSupply: bigint;
  sqrtPriceX96: bigint;
  poolLiquidity: bigint;
  blockNumber: bigint | null;
  blockTimestamp: number | null;
}

export const PROTOCOL_INTERVAL = 12_000;
const cacheKey = (d: Deployment) => `pq.state.${d.chainId}.${d.collection.address}`;
export const protocolKey = (d: Deployment) => ['protocol', d.chainId, d.collection.address] as const;

export async function fetchProtocol(d: Deployment): Promise<ProtocolState> {
  const c = { address: d.collection.address, abi: d.collection.abi };
  const h = { address: d.hook.address, abi: d.hook.abi };
  const t = { address: d.token.address, abi: d.token.abi };
  const sv = { address: d.network.uniswap.stateView, abi: stateViewAbi };
  const poolId = d.manifest.pool.poolId;
  const calls: ViewCall[] = [
    { ...c, functionName: 'totalMinted' },
    { ...c, functionName: 'totalBurned' },
    { ...c, functionName: 'levelState' },
    { ...c, functionName: 'START_BITS' },
    { ...c, functionName: 'LAUNCH_BITS' },
    { ...c, functionName: 'MINT_START' },
    { ...c, functionName: 'mintPrice' },
    { ...c, functionName: 'currentLevel' },
    { ...c, functionName: 'requiredBits' },
    { ...c, functionName: 'liveEligible' },
    { ...c, functionName: 'revealCursor' },
    { ...c, functionName: 'hookDue' },
    { ...h, functionName: 'launched' },
    { ...h, functionName: 'tradingSince' },
    { ...h, functionName: 'launchReserve' },
    { ...h, functionName: 'queue' },
    { ...h, functionName: 'projectDue' },
    { ...h, functionName: 'currentFee' },
    { ...h, functionName: 'capNow' },
    { ...h, functionName: 'launchLiquidity' },
    { ...h, functionName: 'launchEthUsed' },
    { ...h, functionName: 'totals' },
    { ...t, functionName: 'totalSupply' },
    { ...t, functionName: 'launchSupply' },
    { ...sv, functionName: 'getSlot0', args: [poolId] },
    { ...sv, functionName: 'getLiquidity', args: [poolId] },
  ];
  const { results: r, blockNumber, blockTimestamp } = await multicall(poolFor(d.chainId), calls);
  // The collection's core values must be there; pool values may fail before the pool exists.
  for (const i of [0, 1, 2, 6]) if (!r[i].ok) throw new Error('The collection did not answer (unexpected contract response).');
  const ls = val<readonly [number, bigint, bigint]>(r[2], [0, 0n, 0n]);
  const tt = val<readonly [bigint, bigint, bigint, bigint, bigint]>(r[21], [0n, 0n, 0n, 0n, 0n]);
  const s0 = val<readonly [bigint, number, number, number]>(r[24], [0n, 0, 0, 0]);
  const state: ProtocolState = {
    totalMinted: val(r[0], 0n),
    totalBurned: val(r[1], 0n),
    storedLevel: Number(ls[0]),
    lastMintTime: Number(ls[1]),
    lastMintBlock: ls[2],
    startBits: Number(val(r[3], d.manifest.constants.startBits)),
    launchBits: Number(val(r[4], d.manifest.constants.launchBits)),
    mintStart: Number(val(r[5], d.manifest.constants.mintStart)),
    mintPrice: val(r[6], 0n),
    currentLevelAtRead: Number(val(r[7], 0)),
    requiredBitsAtRead: Number(val(r[8], 0)),
    liveEligible: val(r[9], 0n),
    revealCursor: val(r[10], 0n),
    hookDue: val(r[11], 0n),
    launched: val(r[12], false),
    tradingSince: Number(val(r[13], 0n)),
    launchReserve: val(r[14], 0n),
    queue: val(r[15], 0n),
    projectDue: val(r[16], 0n),
    currentFeeAtRead: Number(val(r[17], 0)),
    capNow: val(r[18], 0n),
    launchLiquidity: val(r[19], 0n),
    launchEthUsed: val(r[20], 0n),
    totals: { funded: tt[0], fees: tt[1], spentOnBuyback: tt[2], tokenBurned: tt[3], projectPaid: tt[4] },
    tokenSupply: val(r[22], 0n),
    launchSupply: val(r[23], 0n),
    sqrtPriceX96: s0[0],
    poolLiquidity: val(r[25], 0n),
    blockNumber,
    blockTimestamp,
  };
  saveLocal(cacheKey(d), { at: Date.now(), state });
  return state;
}

export function protocolQuery(d: Deployment) {
  const cached = loadLocal<{ at: number; state: ProtocolState }>(cacheKey(d));
  return {
    queryKey: protocolKey(d),
    queryFn: () => fetchProtocol(d),
    refetchInterval: PROTOCOL_INTERVAL,
    staleTime: PROTOCOL_INTERVAL - 2_000,
    // Last known values from this browser: shown at once, refreshed immediately (they count as stale).
    initialData: cached?.state,
    initialDataUpdatedAt: cached ? Math.min(cached.at, Date.now() - PROTOCOL_INTERVAL) : undefined,
  };
}

export function useProtocol() {
  const d = useDeployment();
  const q = useQuery(protocolQuery(d));
  const now = useNow();
  const ageSeconds = q.dataUpdatedAt ? Math.max(0, now - Math.floor(q.dataUpdatedAt / 1000)) : null;
  return {
    data: q.data,
    error: q.error,
    isLoading: q.isLoading,
    isFetching: q.isFetching,
    refetch: q.refetch,
    dataUpdatedAt: q.dataUpdatedAt,
    /** Values on screen are older than two polls (RPC slow or failing, or a cached copy). */
    stale: !!q.data && ageSeconds !== null && ageSeconds > (2 * PROTOCOL_INTERVAL) / 1000,
    ageSeconds,
  };
}

/** Chain time estimate: the local clock, unless it disagrees with the latest block by more than a minute. */
export function chainNow(localNow: number, blockTimestamp: number | null, blockFetchedAt: number): number {
  if (blockTimestamp == null) return localNow;
  const projected = blockTimestamp + Math.max(0, localNow - blockFetchedAt);
  return Math.abs(localNow - projected) > 60 ? projected : localNow;
}

/** Live view of the controller and epoch, recomputed every second. */
export function useLive() {
  const p = useProtocol();
  const now = useNow();
  const d = useDeployment();
  if (!p.data) return { ...p, live: undefined };
  const s = p.data;
  const t = chainNow(now, s.blockTimestamp, Math.floor(p.dataUpdatedAt / 1000));
  // The launch fee is a function of block.timestamp alone and moves by 0.75 % per second, so it is never taken
  // from the visitor's clock: newest block read + local time passed since that read (lib/math.ts chainTime).
  const feeT = M.chainTime(s.blockTimestamp, Math.floor(p.dataUpdatedAt / 1000), now);
  const state: M.ControllerState = { storedLevel: s.storedLevel, lastMintTime: s.lastMintTime, startBits: s.startBits };
  const ep = M.epochProgress(s.totalMinted);
  const units = M.currentLevel(state, ep.epoch, t);
  const required = M.bitsFromUnits(units);
  const floor = M.floorBits(ep.epoch, s.startBits);
  const live = {
    t,
    state,
    epoch: ep,
    units,
    required,
    floor,
    onFloor: required <= floor,
    nextDropIn: M.nextDropIn(state, ep.epoch, t),
    idle: Math.max(0, t - s.lastMintTime),
    // Minting opens at MINT_START by block.timestamp, so "open" is decided on chain time (newest block read plus the
    // local seconds since that read), never on the visitor's clock. Recomputed every second: the page changes from
    // the countdown to the open state by itself.
    started: feeT >= s.mintStart,
    opensIn: Math.max(0, s.mintStart - feeT),
    price: M.priceOf(s.totalMinted + 1n, d.priceEpoch0),
    nextEpochPrice: M.priceOf(ep.lastId + 1n, d.priceEpoch0),
    nextFloor: M.floorBits(ep.epoch + 1, s.startBits),
    feeT,
    fee: M.feeAt(feeT, s.tradingSince, d.manifest.constants.feeBps, d.manifest.constants.decayStartBps, d.manifest.constants.decayWindowSeconds),
    gateLeft: s.totalMinted >= d.tradingOpensAt ? 0n : d.tradingOpensAt - s.totalMinted,
  };
  return { ...p, live };
}
