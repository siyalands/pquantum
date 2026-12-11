// Live protocol state: one multicall every 12 s (one slot) for the collection, the hook, the token and the pool.
// Derived numbers that move every second (the level decays by itself) are computed client-side from levelState()
// with the mirrored controller in lib/math.ts, and checked against the contract's own currentLevel() at each read.

import { useBlock, useReadContracts } from 'wagmi';
import { parseAbi } from 'viem';
import { useDeployment } from './deployment';
import { useNow } from './clock';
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

export function useProtocol() {
  const d = useDeployment();
  const c = { address: d.collection.address, abi: d.collection.abi, chainId: d.chainId } as const;
  const h = { address: d.hook.address, abi: d.hook.abi, chainId: d.chainId } as const;
  const t = { address: d.token.address, abi: d.token.abi, chainId: d.chainId } as const;
  const sv = { address: d.network.uniswap.stateView, abi: stateViewAbi, chainId: d.chainId } as const;
  const poolId = d.manifest.pool.poolId;

  const q = useReadContracts({
    allowFailure: false,
    contracts: [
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
    ],
    query: { refetchInterval: 12_000, staleTime: 6_000, retry: 2 },
  });
  const block = useBlock({ chainId: d.chainId, query: { refetchInterval: 12_000, staleTime: 6_000 } });

  let data: ProtocolState | undefined;
  if (q.data) {
    const r = q.data;
    const ls = r[2] as readonly [number, bigint, bigint];
    const tt = r[21] as readonly [bigint, bigint, bigint, bigint, bigint];
    const s0 = r[24] as readonly [bigint, number, number, number];
    data = {
      totalMinted: r[0] as bigint,
      totalBurned: r[1] as bigint,
      storedLevel: Number(ls[0]),
      lastMintTime: Number(ls[1]),
      lastMintBlock: ls[2],
      startBits: Number(r[3]),
      launchBits: Number(r[4]),
      mintStart: Number(r[5]),
      mintPrice: r[6] as bigint,
      currentLevelAtRead: Number(r[7]),
      requiredBitsAtRead: Number(r[8]),
      liveEligible: r[9] as bigint,
      revealCursor: r[10] as bigint,
      hookDue: r[11] as bigint,
      launched: r[12] as boolean,
      tradingSince: Number(r[13]),
      launchReserve: r[14] as bigint,
      queue: r[15] as bigint,
      projectDue: r[16] as bigint,
      currentFeeAtRead: Number(r[17]),
      capNow: r[18] as bigint,
      launchLiquidity: r[19] as bigint,
      launchEthUsed: r[20] as bigint,
      totals: { funded: tt[0], fees: tt[1], spentOnBuyback: tt[2], tokenBurned: tt[3], projectPaid: tt[4] },
      tokenSupply: r[22] as bigint,
      launchSupply: r[23] as bigint,
      sqrtPriceX96: s0[0],
      poolLiquidity: r[25] as bigint,
      blockNumber: block.data?.number ?? null,
      blockTimestamp: block.data ? Number(block.data.timestamp) : null,
    };
  }
  return { data, error: q.error, isLoading: q.isLoading, refetch: q.refetch, isFetching: q.isFetching, dataUpdatedAt: q.dataUpdatedAt };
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
    started: t >= s.mintStart,
    price: M.priceOf(s.totalMinted + 1n, d.priceEpoch0),
    nextEpochPrice: M.priceOf(ep.lastId + 1n, d.priceEpoch0),
    nextFloor: M.floorBits(ep.epoch + 1, s.startBits),
    fee: M.feeAt(t, s.tradingSince, d.manifest.constants.feeBps, d.manifest.constants.decayStartBps, d.manifest.constants.decayWindowSeconds),
    gateLeft: s.totalMinted >= d.tradingOpensAt ? 0n : d.tradingOpensAt - s.totalMinted,
  };
  return { ...p, live };
}
