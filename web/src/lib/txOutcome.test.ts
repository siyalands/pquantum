import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, type Abi, type Log } from 'viem';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { creditedRent, failureLabel, simulationBlock } from './txOutcome';
import { findCreditApi, recipientProblem } from './creditApi';
import { guardTx } from './txGuard';
import { collectionAbi } from '../generated/abi';

const coll = '0x1111111111111111111111111111111111111111';
const hook = '0x2222222222222222222222222222222222222222';
const other = '0x3333333333333333333333333333333333333333';
const me = '0x4444444444444444444444444444444444444444';
const abi = collectionAbi as unknown as Abi;

function deferred(address: string, to: string, amount: bigint): Log {
  return {
    address,
    topics: encodeEventTopics({ abi, eventName: 'RentDeferred', args: { to } } as Parameters<typeof encodeEventTopics>[0]),
    data: encodeAbiParameters([{ type: 'uint256' }], [amount]),
    blockHash: null, blockNumber: null, logIndex: null, transactionHash: null, transactionIndex: null, removed: false,
  } as unknown as Log;
}

describe('failureLabel', () => {
  it('says "Not sent." only when nothing left the wallet', () => {
    expect(failureLabel({})).toBe('Not sent.');
    expect(failureLabel({ hash: '0xabc', reverted: true })).toBe('Reverted.');
    expect(failureLabel({ hash: '0xabc' })).toBe('Sent, but not confirmed.');
  });
});

describe('creditedRent', () => {
  it('is zero for a receipt without RentDeferred', () => expect(creditedRent([], coll, abi)).toBe(0n));
  it('sums RentDeferred of the collection', () => {
    expect(creditedRent([deferred(coll, me, 14n), deferred(coll, me, 28n)], coll, abi)).toBe(42n);
    expect(creditedRent([deferred(coll.toUpperCase().replace('0X', '0x'), me, 5n)], coll, abi)).toBe(5n);
  });
  it('ignores the same event from another contract', () => expect(creditedRent([deferred(other, me, 14n)], coll, abi)).toBe(0n));
  it('is zero with an ABI that has no such event', () => expect(creditedRent([deferred(coll, me, 14n)], coll, [])).toBe(0n));
});

describe('credit withdrawal to another address', () => {
  it('is found in the real collection ABI', () => expect(findCreditApi(abi as unknown as unknown[])).toEqual({ view: 'owed', withdraw: 'withdrawOwed', withdrawTo: 'withdrawOwedTo' }));
  it('validates the receiver', () => {
    const contracts = [coll, hook];
    expect(recipientProblem(other, me, contracts)).toBeNull();
    expect(recipientProblem(`  ${other} `, me, contracts)).toBeNull();
    expect(recipientProblem('0x1234', me, contracts)).toMatch(/full address/);
    expect(recipientProblem('vitalik.eth', me, contracts)).toMatch(/full address/);
    // mixed case is a checksum: a typo in it is caught before anything is built
    expect(recipientProblem('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', me, contracts)).toBeNull();
    expect(recipientProblem('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92267', me, contracts)).toMatch(/checksum/);
    expect(recipientProblem('0xF39FD6E51AAD88F6F4CE6AB8827279CFFFB92266', me, contracts)).toMatch(/checksum/);
    expect(recipientProblem('0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266', me, contracts)).toBeNull();
    expect(recipientProblem('0x' + '0'.repeat(40), me, contracts)).toMatch(/zero address/);
    expect(recipientProblem(me.toUpperCase().replace('0X', '0x'), me, contracts)).toMatch(/connected account/);
    expect(recipientProblem(coll, me, contracts)).toMatch(/PQuantum contract/);
  });
  it('is guarded: one valid, non-zero, non-project address and no value', () => {
    const D = [{ chainId: 11155111, collection: coll, hook, priceEpoch0: 10n ** 15n }];
    const g = (args: readonly unknown[] | undefined, value = 0n) => () => guardTx({ chainId: 11155111, address: coll, functionName: 'withdrawOwedTo', args, value }, D);
    expect(g([other])).not.toThrow();
    expect(g(undefined)).toThrow(/receiving address/);
    expect(g([])).toThrow(/receiving address/);
    expect(g([other, other])).toThrow(/receiving address/);
    expect(g(['0x1234'])).toThrow(/receiving address/);
    expect(g(['0x' + '0'.repeat(40)])).toThrow(/receiving address/);
    expect(g([coll])).toThrow(/PQuantum contract/);
    expect(g([hook])).toThrow(/PQuantum contract/);
    expect(g([other], 1n)).toThrow(/only a mint/);
    expect(() => guardTx({ chainId: 11155111, address: hook, functionName: 'withdrawOwedTo', args: [other] }, D)).toThrow(/not an action/);
  });
});

describe('simulation block', () => {
  it('is the pending block only on request', () => {
    expect(simulationBlock(true)).toEqual({ blockTag: 'pending' });
    expect(simulationBlock(false)).toEqual({});
    expect(simulationBlock()).toEqual({});
  });
  it('is requested by the mint: on the newest block a mint simulates as OneMintPerBlock after every mint', () => {
    const mine = readFileSync(join(__dirname, '..', 'pages', 'Mine.tsx'), 'utf8');
    expect(/functionName: 'mint',\s*args,\s*asNextBlock: true,/.test(mine)).toBe(true);
    const tx = readFileSync(join(__dirname, '..', 'state', 'tx.ts'), 'utf8');
    expect(tx).toContain('...simulationBlock(req.asNextBlock)');
  });
});
