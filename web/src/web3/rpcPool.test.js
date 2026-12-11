import { describe, expect, it } from 'vitest';
import { AllEndpointsFailedError, RpcError, RpcPool, isDeterministic } from './rpcPool';
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });
const ok = (result) => json({ jsonrpc: '2.0', id: 1, result });
function pool(behaviours, extra = {}) {
    const calls = [];
    let clock = 1_000_000;
    const f = (async (url, init) => {
        const { method } = JSON.parse(String(init.body));
        calls.push(`${new URL(url).host}:${method}`);
        const b = behaviours[url](method);
        if (b === 'neterr')
            throw new TypeError('Failed to fetch');
        if (b === 'hang')
            return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
        return b;
    });
    const p = new RpcPool({
        chainId: 11155111,
        endpoints: Object.keys(behaviours).map((url) => ({ url, logRange: 1000 })),
        fetch: f,
        now: () => clock,
        timeoutMs: 30,
        heavyTimeoutMs: 30,
        ...extra,
    });
    return { p, calls, tick: (ms) => (clock += ms) };
}
const chain = (method, result) => (method === 'eth_chainId' ? ok('0xaa36a7') : ok(result));
const A = 'https://a.example/rpc', B = 'https://b.example/rpc', C = 'https://c.example/rpc';
describe('RpcPool failover', () => {
    it('uses the first endpoint when healthy', async () => {
        const { p, calls } = pool({ [A]: (m) => chain(m, '0x10'), [B]: (m) => chain(m, '0x10') });
        expect(await p.request({ method: 'eth_blockNumber' })).toBe('0x10');
        expect(calls).toEqual(['a.example:eth_chainId', 'a.example:eth_blockNumber']);
    });
    it.each([
        ['HTTP 429', () => json({ error: 'rate' }, 429, { 'retry-after': '120' })],
        ['HTTP 500', () => json({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'internal error' } }, 500)],
        ['HTML body', () => new Response('<html>bad gateway</html>', { status: 502 })],
        ['malformed', () => json([1, 2])],
        ['no result', () => json({ jsonrpc: '2.0', id: 1 })],
        ['rate-limit JSON error', () => json({ jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'limit exceeded' } })],
        ['network error', () => 'neterr'],
        ['hung connection', () => 'hang'],
    ])('fails over on %s', async (_n, bad) => {
        const { p } = pool({ [A]: (m) => (m === 'eth_chainId' ? ok('0xaa36a7') : bad()), [B]: (m) => chain(m, '0x20') });
        expect(await p.request({ method: 'eth_call', params: [] })).toBe('0x20');
        expect(p.endpoints[0].cooldownUntil).toBeGreaterThan(0);
        expect(p.ranked()[0].url).toBe(B);
    });
    it('honours Retry-After on 429', async () => {
        const { p } = pool({ [A]: (m) => (m === 'eth_chainId' ? ok('0xaa36a7') : json({}, 429, { 'retry-after': '600' })), [B]: (m) => chain(m, '0x1') });
        await p.request({ method: 'eth_call' });
        expect(p.endpoints[0].cooldownUntil - 1_000_000).toBe(600_000);
    });
    it('drops an endpoint on the wrong chain for good', async () => {
        const { p } = pool({ [A]: () => ok('0x1'), [B]: (m) => chain(m, '0x5') });
        expect(await p.request({ method: 'eth_call' })).toBe('0x5');
        expect(p.endpoints[0].dead).toBe(true);
        expect(p.ranked().map((e) => e.url)).toEqual([B]);
    });
    it('fails over when the first two endpoints are broken', async () => {
        const { p } = pool({ [A]: () => 'neterr', [B]: (m) => (m === 'eth_chainId' ? ok('0xaa36a7') : 'hang'), [C]: (m) => chain(m, '0x7') });
        expect(await p.request({ method: 'eth_call' })).toBe('0x7');
    });
    it('hedges a hung endpoint without waiting for its timeout', async () => {
        const { p } = pool({ [A]: (m) => (m === 'eth_chainId' ? ok('0xaa36a7') : 'hang'), [B]: (m) => chain(m, '0x2') }, { timeoutMs: 5_000, heavyTimeoutMs: 5_000, hedgeMs: 10 });
        const t0 = Date.now();
        expect(await p.request({ method: 'eth_blockNumber' })).toBe('0x2');
        expect(Date.now() - t0).toBeLessThan(1_000);
        expect(p.ranked()[0].url).toBe(B);
    });
    it('rejects a stale block height and fails over', async () => {
        const { p } = pool({ [A]: (m) => chain(m, '0x64'), [B]: (m) => chain(m, '0x96') });
        p.noteHeight(0x96);
        expect(await p.request({ method: 'eth_blockNumber' })).toBe('0x96');
        expect(p.endpoints[0].lastError).toMatch(/behind/);
    });
    it('lets a validator reject a result', async () => {
        const { p } = pool({ [A]: (m) => chain(m, 'bad'), [B]: (m) => chain(m, 'good') });
        const r = await p.request({ method: 'eth_call' }, { validate: (x) => { if (x !== 'good')
                throw new Error('nope'); } });
        expect(r).toBe('good');
    });
    it('returns a revert at once without failing over', async () => {
        const { p, calls } = pool({ [A]: (m) => (m === 'eth_chainId' ? ok('0xaa36a7') : json({ jsonrpc: '2.0', id: 1, error: { code: 3, message: 'execution reverted', data: '0x1234' } })), [B]: (m) => chain(m, '0x1') });
        await expect(p.request({ method: 'eth_call' })).rejects.toBeInstanceOf(RpcError);
        expect(calls.some((c) => c.startsWith('b.example'))).toBe(false);
        expect(p.endpoints[0].cooldownUntil).toBe(0);
    });
    it('throws AllEndpointsFailedError when all fail, and while all cool down tries each at most once per request', async () => {
        const { p, calls } = pool({ [A]: () => 'neterr', [B]: () => 'neterr' });
        await expect(p.request({ method: 'eth_call' })).rejects.toBeInstanceOf(AllEndpointsFailedError);
        calls.length = 0;
        await expect(p.request({ method: 'eth_call' })).rejects.toThrow(/every RPC endpoint/);
        expect(calls.length).toBeLessThanOrEqual(2);
    });
    it('recovers after the cooldown', async () => {
        let broken = true;
        const { p, tick } = pool({ [A]: (m) => (broken ? 'neterr' : chain(m, '0xa')), [B]: (m) => chain(m, '0xb') });
        expect(await p.request({ method: 'eth_call' })).toBe('0xb');
        broken = false;
        tick(60_000);
        p.endpoints[1].latency = 5_000; // B got slow
        expect(await p.request({ method: 'eth_call' })).toBe('0xa');
    });
    it('restricts log queries to capable endpoints', async () => {
        const { p, calls } = pool({ [A]: (m) => chain(m, []), [B]: (m) => chain(m, []) });
        p.endpoints[0].logRange = 0;
        await p.request({ method: 'eth_getLogs', params: [{}] }, { only: (e) => e.logRange >= 1000 });
        expect(calls.every((c) => c.startsWith('b.example'))).toBe(true);
    });
    it('classifies deterministic errors', () => {
        expect(isDeterministic(3, '')).toBe(true);
        expect(isDeterministic(-32000, 'execution reverted: WrongPayment')).toBe(true);
        expect(isDeterministic(-32000, 'header not found')).toBe(false);
        expect(isDeterministic(-32005, 'rate limit')).toBe(false);
    });
});
