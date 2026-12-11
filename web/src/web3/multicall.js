// Many view calls in one eth_call through Multicall3 (deployed at the same address on every chain the site uses),
// sent through the RPC pool. Every batch also reads the block number and timestamp, so each answer says which block
// it describes and an endpoint that lags behind the best height seen is skipped (the pool fails over).
import { decodeFunctionResult, encodeFunctionData, parseAbi } from 'viem';
export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const mc3Abi = parseAbi([
    'struct Call3 { address target; bool allowFailure; bytes callData; }',
    'struct Result { bool success; bytes returnData; }',
    'function aggregate3(Call3[] calls) payable returns (Result[] returnData)',
    'function getBlockNumber() view returns (uint256 blockNumber)',
    'function getCurrentBlockTimestamp() view returns (uint256 timestamp)',
]);
/** Calls per eth_call: small enough for every endpoint's request-size limit (checked by check:rpc). */
export const MAX_CALLS_PER_BATCH = 100;
export async function multicall(pool, calls, o = {}) {
    if (calls.length > MAX_CALLS_PER_BATCH) {
        // split, at most 3 requests in flight, keep order, report the lowest block (conservative)
        const slices = [];
        for (let i = 0; i < calls.length; i += MAX_CALLS_PER_BATCH)
            slices.push(calls.slice(i, i + MAX_CALLS_PER_BATCH));
        const parts = new Array(slices.length);
        let next = 0;
        const worker = async () => {
            while (next < slices.length) {
                const i = next++;
                parts[i] = await multicall(pool, slices[i], o);
            }
        };
        await Promise.all([worker(), worker(), worker()]);
        return {
            results: parts.flatMap((p) => p.results),
            blockNumber: parts.reduce((m, p) => (p.blockNumber < m ? p.blockNumber : m), parts[0].blockNumber),
            blockTimestamp: Math.min(...parts.map((p) => p.blockTimestamp)),
        };
    }
    const encoded = [
        { target: MULTICALL3, allowFailure: false, callData: encodeFunctionData({ abi: mc3Abi, functionName: 'getBlockNumber' }) },
        { target: MULTICALL3, allowFailure: false, callData: encodeFunctionData({ abi: mc3Abi, functionName: 'getCurrentBlockTimestamp' }) },
        ...calls.map((c) => ({
            target: c.address,
            allowFailure: true,
            callData: encodeFunctionData({ abi: c.abi, functionName: c.functionName, args: c.args ?? [] }),
        })),
    ];
    const data = encodeFunctionData({ abi: mc3Abi, functionName: 'aggregate3', args: [encoded] });
    let decoded = [];
    await pool.request({ method: 'eth_call', params: [{ to: MULTICALL3, data }, 'latest'] }, {
        timeoutMs: o.timeoutMs,
        validate: (raw, e) => {
            if (typeof raw !== 'string' || !raw.startsWith('0x'))
                throw new Error('malformed eth_call result');
            decoded = decodeFunctionResult({ abi: mc3Abi, functionName: 'aggregate3', data: raw });
            if (decoded.length !== encoded.length)
                throw new Error('malformed multicall result');
            const h = BigInt(decoded[0].returnData);
            pool.checkHeight(Number(h), e);
        },
    });
    const blockNumber = BigInt(decoded[0].returnData);
    const blockTimestamp = Number(BigInt(decoded[1].returnData));
    const results = calls.map((c, i) => {
        const r = decoded[i + 2];
        if (!r.success)
            return { ok: false };
        try {
            const value = decodeFunctionResult({ abi: c.abi, functionName: c.functionName, data: r.returnData });
            return { ok: true, value };
        }
        catch {
            return { ok: false };
        }
    });
    return { results, blockNumber, blockTimestamp };
}
/** Value of a successful result, else the fallback. */
export function val(r, fallback) {
    return r && r.ok ? r.value : fallback;
}
