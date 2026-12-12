import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ALLOWED_FUNCTIONS, guardTx, TxGuardError } from './txGuard';
import { findCreditApi } from './creditApi';
import { match, parseTokenId, pathFromHash } from './route';
import { parseRpcList, rpcEndpoints } from '../config/networks';
import { priceOf, TX_GAS_CAP } from './math';
import { chooseStrategy, chunks, logScanCost, ownerScanCost, rangeLadder } from './ownedPlan';
import { fromJson, toJson } from './persist';

const D = [{ chainId: 11155111, collection: '0x1111111111111111111111111111111111111111', hook: '0x2222222222222222222222222222222222222222', priceEpoch0: 10n ** 15n }];
const coll = D[0].collection;

describe('guardTx', () => {
  const g = (r: Partial<Parameters<typeof guardTx>[0]>, o?: Parameters<typeof guardTx>[2]) => () => guardTx({ chainId: 11155111, address: coll, functionName: 'claim', ...r }, D, o);
  it('allows offered calls on manifest contracts', () => {
    expect(g({})).not.toThrow();
    expect(g({ address: coll.toUpperCase().replace('0X', '0x') })).not.toThrow();
    expect(g({ address: D[0].hook, functionName: 'openPool' })).not.toThrow();
  });
  it('allows exactly four calls on the hook: openPool and the three maintenance calls', () => {
    expect([...ALLOWED_FUNCTIONS.hook].sort()).toEqual(['buyback', 'openPool', 'unwrapRoyalties', 'withdrawProject']);
    for (const functionName of ALLOWED_FUNCTIONS.hook) expect(g({ address: D[0].hook, functionName })).not.toThrow();
    // only on the hook address, never on the collection
    for (const functionName of ['withdrawProject', 'buyback', 'unwrapRoyalties', 'openPool']) expect(g({ functionName })).toThrow(/not an action/);
    // nothing else of the hook's ABI: the internal buyback entry, the testnet sweep, hook callbacks, lookalikes
    for (const functionName of ['buybackInSwap', 'sweep', 'sweepAll', 'withdraw', 'withdrawProjectTo', 'withdrawOwed', 'unwrap', 'beforeSwap', 'unlockCallback', 'claim', 'burn']) {
      expect(g({ address: D[0].hook, functionName })).toThrow(TxGuardError);
    }
    // no ETH, no arguments, capped gas
    for (const functionName of ['withdrawProject', 'buyback', 'unwrapRoyalties']) {
      expect(g({ address: D[0].hook, functionName, value: 1n })).toThrow(/only a mint/);
      expect(g({ address: D[0].hook, functionName, args: ['0x3333333333333333333333333333333333333333'] })).toThrow(/no argument/);
      expect(g({ address: D[0].hook, functionName, args: [] })).not.toThrow();
      expect(g({ address: D[0].hook, functionName, gas: TX_GAS_CAP + 1n })).toThrow(/gas/);
      expect(g({ chainId: 1, address: D[0].hook, functionName })).toThrow(/not a PQuantum deployment/);
    }
  });
  it('every hook call the guard allows exists in both hook ABIs, without inputs and non-payable', () => {
    for (const name of ['Hook', 'TestnetHook']) {
      const j = JSON.parse(readFileSync(join(process.cwd(), '..', 'contracts', 'integration', 'abi', `${name}.json`), 'utf8'));
      const abi: { type: string; name?: string; inputs?: unknown[]; stateMutability?: string }[] = j.abi ?? j;
      for (const fn of ALLOWED_FUNCTIONS.hook) {
        const f = abi.filter((x) => x.type === 'function' && x.name === fn);
        expect(f.length, `${name}.${fn}`).toBe(1);
        expect(f[0].inputs?.length, `${name}.${fn} inputs`).toBe(0);
        expect(f[0].stateMutability, `${name}.${fn}`).toBe('nonpayable');
      }
      for (const e of ['NothingDue', 'TransferFailed', 'TradingClosed']) expect(abi.some((x) => x.type === 'error' && x.name === e), `${name} error ${e}`).toBe(true);
      for (const v of ['projectDue', 'queue', 'capNow']) expect(abi.some((x) => x.type === 'function' && x.name === v && x.stateMutability === 'view'), `${name}.${v}`).toBe(true);
    }
  });
  it('refuses other chains, targets and functions', () => {
    expect(g({ chainId: 1 })).toThrow(TxGuardError);
    expect(g({ address: '0x3333333333333333333333333333333333333333' })).toThrow(/manifest/);
    expect(g({ address: '0x1234' })).toThrow(/malformed/);
    expect(g({ functionName: 'approve' })).toThrow(/not an action/);
    expect(g({ functionName: 'setApprovalForAll' })).toThrow(TxGuardError);
    expect(g({ functionName: 'transferFrom' })).toThrow(TxGuardError);
    expect(g({ address: D[0].hook, functionName: 'mint' })).toThrow(TxGuardError);
  });
  it('requires the exact formula price for mint and zero value elsewhere', () => {
    const price = priceOf(6n, D[0].priceEpoch0);
    expect(g({ functionName: 'mint', value: price }, { totalMinted: 5n })).not.toThrow();
    expect(g({ functionName: 'mint', value: price + 1n }, { totalMinted: 5n })).toThrow(/price/);
    expect(g({ functionName: 'mint', value: price })).toThrow(/not checked/);
    expect(g({ value: 1n })).toThrow(/only a mint/);
    expect(g({ value: -1n })).toThrow(/negative/);
  });
  it('caps gas', () => {
    expect(g({ gas: TX_GAS_CAP })).not.toThrow();
    expect(g({ gas: TX_GAS_CAP + 1n })).toThrow(/gas/);
    expect(g({ gas: 0n })).toThrow(/gas/);
  });
  it('targetOnly skips value checks', () => {
    expect(g({ functionName: 'mint' }, { targetOnly: true })).not.toThrow();
  });
  it('allows no approval or transfer functions at all', () => {
    const all = [...ALLOWED_FUNCTIONS.collection, ...ALLOWED_FUNCTIONS.hook];
    expect(all.filter((f) => /approv|transfer|permit|sign/i.test(f))).toEqual([]);
  });
});

describe('findCreditApi', () => {
  const view = { type: 'function', name: 'creditOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] };
  const wd = { type: 'function', name: 'withdrawCredit', stateMutability: 'nonpayable', inputs: [], outputs: [] };
  it('finds the ledger when both functions exist', () => expect(findCreditApi([view, wd])).toEqual({ view: 'creditOf', withdraw: 'withdrawCredit' }));
  it('finds the v1.2 ledger (owed / withdrawOwed / withdrawOwedTo)', () => {
    expect(findCreditApi([{ ...view, name: 'owed' }, { ...wd, name: 'withdrawOwed' }, { ...wd, name: 'withdrawOwedTo', inputs: [{ type: 'address' }] }])).toEqual({ view: 'owed', withdraw: 'withdrawOwed', withdrawTo: 'withdrawOwedTo' });
  });
  it('offers no "to" variant the guard does not allow', () => {
    expect(findCreditApi([{ ...view, name: 'owed' }, { ...wd, name: 'withdrawOwed' }, { ...wd, name: 'withdrawAllTo', inputs: [{ type: 'address' }] }])).toEqual({ view: 'owed', withdraw: 'withdrawOwed' });
  });
  it('is null without the ledger', () => {
    expect(findCreditApi([view])).toBeNull();
    expect(findCreditApi([wd])).toBeNull();
    expect(findCreditApi([view, { ...wd, name: 'withdrawAll' }])).toBeNull(); // not in the guard allowlist
    expect(findCreditApi([view, { ...wd, inputs: [{ type: 'address' }] }])).toBeNull();
  });
});

describe('hash routes', () => {
  it('normalises', () => {
    expect(pathFromHash('')).toBe('/');
    expect(pathFromHash('#/mine')).toBe('/mine');
    expect(pathFromHash('#/nft/5?x=1')).toBe('/nft/5');
  });
  it('rejects odd input', () => {
    expect(pathFromHash('#//evil.example')).toBe('/');
    expect(pathFromHash('#javascript:alert(1)')).toBe('/');
    expect(pathFromHash('#/' + 'a'.repeat(500)).length).toBeLessThanOrEqual(200);
    expect(pathFromHash('#/nft/‮1')).toBe('/nft/1'); // control and bidi characters are stripped
  });
  it('matches and decodes safely', () => {
    expect(match('/nft/:id', '/nft/12')).toEqual({ id: '12' });
    expect(match('/nft/:id', '/nft/%E0%A4%A')).toBeNull();
    expect(match('/nft/:id', '/nft/1/2')).toBeNull();
  });
  it('parses token ids', () => {
    expect(parseTokenId('1')).toBe(1n);
    expect(parseTokenId('18446744073709551615')).toBe(2n ** 64n - 1n);
    for (const bad of ['0', '01', '-1', '1e3', ' 1', '18446744073709551616', '0x10', '']) expect(parseTokenId(bad)).toBeNull();
  });
});

describe('RPC configuration', () => {
  it('accepts only https URLs without credentials', () => {
    expect(parseRpcList('https://a.example/x, https://b.example  http://c.example https://u:p@d.example javascript:1')).toEqual(['https://a.example/x', 'https://b.example']);
  });
  it('puts the env provider first and dedupes', () => {
    const list = rpcEndpoints(11155111, { VITE_RPC_URLS_11155111: 'https://my.provider.example/key', VITE_RPC_LOG_RANGE_11155111: '5000' });
    expect(list[0]).toMatchObject({ url: 'https://my.provider.example/key', logRange: 5000 });
    expect(list.length).toBeGreaterThanOrEqual(5);
    expect(new Set(list.map((e) => e.url)).size).toBe(list.length);
  });
  it('ships at least four operators per chain', () => {
    for (const id of [1, 11155111]) {
      const hosts = rpcEndpoints(id, {}).map((e) => new URL(e.url).hostname.split('.').slice(-2).join('.'));
      expect(new Set(hosts).size).toBeGreaterThanOrEqual(4);
    }
  });
  it('the CSP connect-src lists exactly the shipped RPC origins', () => {
    const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
    const csp = vercel.headers[0].headers.find((h: { key: string }) => h.key === 'Content-Security-Policy').value as string;
    const connect = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('connect-src'))!.split(/\s+/).slice(1).filter((s) => s !== "'self'");
    const origins = new Set([1, 11155111].flatMap((id) => rpcEndpoints(id, {}).map((e) => new URL(e.url).origin)));
    expect(new Set(connect)).toEqual(origins);
  });
});

describe('owned-NFT planning', () => {
  it('costs', () => {
    expect(ownerScanCost(0n)).toBe(0);
    expect(ownerScanCost(101n)).toBe(2);
    expect(logScanCost(0, 9999, 1000)).toBe(10);
    expect(logScanCost(10, 5, 1000)).toBe(0);
  });
  it('strategy', () => {
    expect(chooseStrategy({ totalMinted: 20_000n, from: 0, head: 100_000, maxLogRange: 10_000 })).toBe('logs');
    expect(chooseStrategy({ totalMinted: 100n, from: 0, head: 1_000_000, maxLogRange: 1_000 })).toBe('owners');
    expect(chooseStrategy({ totalMinted: 100n, from: 0, head: 10, maxLogRange: 0 })).toBe('owners');
  });
  it('chunks and ladder', () => {
    expect(chunks(0, 2500, 1000)).toEqual([[0, 999], [1000, 1999], [2000, 2500]]);
    expect(rangeLadder([1000, 0, 50000, 1000, 10000])).toEqual([50000, 10000, 1000]);
  });
});

describe('persist', () => {
  it('round-trips bigints', () => {
    const v = { a: 2n ** 200n, b: [1n, 'x'], c: null };
    expect(fromJson(toJson(v))).toEqual(v);
  });
});

describe('source rules', () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) { if (f !== 'generated') walk(p); }
      else if (/\.(tsx?)$/.test(f) && !/\.test\.ts$/.test(f)) files.push(p);
    }
  };
  walk(new URL('..', import.meta.url).pathname);
  // comments removed: they may name the methods the site does not use
  const src = files.map((f) => [f, readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')] as const);
  it('never asks a wallet to sign messages or approvals', () => {
    for (const [f, s] of src) expect([f, /signMessage|signTypedData|personal_sign|eth_sign\b|eth_signTypedData|useSign|setApprovalForAll|['"]approve['"]/.test(s)]).toEqual([f, false]);
  });
  it('never inserts markup', () => {
    for (const [f, s] of src) expect([f, /dangerouslySetInnerHTML|\.innerHTML\s*=|outerHTML|insertAdjacentHTML|document\.write|new Function|\beval\(/.test(s)]).toEqual([f, false]);
  });
  it('has no remote script or style references', () => {
    for (const [f, s] of src) expect([f, /<script[^>]+src=["']https?:|@import\s+url\(["']?https?:/.test(s)]).toEqual([f, false]);
  });
});
