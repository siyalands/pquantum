import { describe, expect, it } from 'vitest';
import { filterIds, needsInside, NO_FILTER, parseIdQuery, sumInside } from './gallery';
import { epochOf } from './math';

const inside = new Map<string, bigint>([['1', 5n], ['3', 9n], ['9', 9n], ['10', 0n]]);

describe('parseIdQuery', () => {
  it('reads a number with or without #', () => {
    expect(parseIdQuery('12')).toBe(12n);
    expect(parseIdQuery(' #12 ')).toBe(12n);
    expect(parseIdQuery('1,016')).toBe(1016n);
  });
  it('rejects everything else', () => {
    for (const q of ['', '0', 'abc', '12a', '-3', '1e3', '0x10']) expect(parseIdQuery(q)).toBeNull();
  });
});

describe('filterIds', () => {
  it('lists every id, newest first, without a filter', () => {
    expect(filterIds(4n, NO_FILTER, epochOf)).toEqual([4n, 3n, 2n, 1n]);
    expect(filterIds(0n, NO_FILTER, epochOf)).toEqual([]);
  });
  it('searches one number and gives nothing for a number that does not exist', () => {
    expect(filterIds(10n, { ...NO_FILTER, query: '#7' }, epochOf)).toEqual([7n]);
    expect(filterIds(10n, { ...NO_FILTER, query: '11' }, epochOf)).toEqual([]);
    expect(filterIds(10n, { ...NO_FILTER, query: 'x' }, epochOf)).toEqual([]);
  });
  it('filters by epoch', () => {
    expect(filterIds(10n, { ...NO_FILTER, epoch: 0 }, epochOf)).toEqual([8n, 7n, 6n, 5n, 4n, 3n, 2n, 1n]);
    expect(filterIds(10n, { ...NO_FILTER, epoch: 1 }, epochOf)).toEqual([10n, 9n]);
  });
  it('keeps only NFTs with something inside and sorts by amount, newer first on a tie', () => {
    expect(filterIds(10n, { ...NO_FILTER, insideOnly: true }, epochOf, inside)).toEqual([9n, 3n, 1n]);
    expect(filterIds(10n, { ...NO_FILTER, insideOnly: true, sort: 'inside' }, epochOf, inside)).toEqual([9n, 3n, 1n]);
    expect(filterIds(3n, { ...NO_FILTER, sort: 'inside' }, epochOf, inside)).toEqual([3n, 1n, 2n]);
    expect(filterIds(3n, { ...NO_FILTER, sort: 'oldest' }, epochOf)).toEqual([1n, 2n, 3n]);
  });
  it('filters by tier; an NFT without a tier never matches', () => {
    const tiers = new Map<string, number>([['1', 0], ['2', 5], ['4', 5]]);
    expect(filterIds(5n, { ...NO_FILTER, tier: 5 }, epochOf, undefined, tiers)).toEqual([4n, 2n]);
    expect(filterIds(5n, { ...NO_FILTER, tier: 3 }, epochOf, undefined, tiers)).toEqual([]);
    expect(filterIds(5n, { ...NO_FILTER, tier: 0 }, epochOf)).toEqual([]);
  });
  it('knows when it needs the amounts, and sums them', () => {
    expect(needsInside(NO_FILTER)).toBe(false);
    expect(needsInside({ ...NO_FILTER, sort: 'inside' })).toBe(true);
    expect(sumInside([1n, 3n, 4n], inside)).toBe(14n);
    expect(sumInside([1n], undefined)).toBe(0n);
  });
});
