import { describe, expect, it } from 'vitest';
import * as F from './format';

describe('format', () => {
  it('ETH keeps every decimal and never rounds', () => {
    expect(F.formatEth(69_000_000_000_000n)).toBe('0.000069 ETH');
    expect(F.formatEth(1_536_606_000_000_000_000n)).toBe('1.536606 ETH');
    expect(F.formatEth(1n)).toBe('0.000000000000000001 ETH');
    expect(F.formatEth(0n)).toBe('0 ETH');
    expect(F.formatEth(1234n * 10n ** 18n)).toBe('1,234 ETH');
  });
  it('short ETH truncates and marks the cut', () => {
    expect(F.formatEthShort(69_000_000_000_000n)).toBe('0.000069 ETH');
    expect(F.formatEthShort(1_234_567_891_234_567_891n)).toBe('1.234567… ETH');
    expect(F.formatEthShort(5n)).toBe('< 0.000001 ETH');
  });
  it('PQ', () => {
    expect(F.formatPQ(1000n * 10n ** 18n)).toBe('1,000 PQ');
    expect(F.formatPQ(966_666_666_666_666_666_666n)).toBe('966.666666… PQ');
    expect(F.formatPQ(307_321_200_000_000_000_000_000n)).toBe('307,321.2 PQ');
  });
  it('integers, addresses, bits', () => {
    expect(F.formatInt(1016)).toBe('1,016');
    expect(F.formatInt(12_317_315n)).toBe('12,317,315');
    expect(F.formatInt(-5)).toBe('−5');
    expect(F.shortAddr('0xA16aD36021E6a621933d4a7aBB7f01F992385526')).toBe('0xA16a…5526');
    expect(F.formatBits(68)).toBe('68 bits');
    expect(F.formatBitsAdj(68)).toBe('68-bit');
    expect(F.unitsAsBits(13020)).toBe('54.25');
  });
  it('durations and dates', () => {
    expect(F.formatDuration(0.4)).toBe('< 1 s');
    expect(F.formatDuration(45)).toBe('45 s');
    expect(F.formatDuration(600)).toBe('10 min');
    expect(F.formatDuration(3 * 3600)).toBe('3.0 h');
    expect(F.formatDuration(5 * 86400)).toBe('5.0 d');
    expect(F.formatDuration(Infinity)).toBe('–');
    expect(F.formatClock(187)).toBe('3:07');
    expect(F.formatClock(3723)).toBe('1:02:03');
    expect(F.formatUtc(1797012739)).toBe('2026-12-11 18:12 UTC');
    expect(F.formatUtc(0)).toBe('1970-01-01 00:00 UTC');
  });
  it('rates and percent', () => {
    expect(F.formatRate(126_500_000)).toBe('126.5 M ops/s');
    expect(F.formatRate(0)).toBe('–');
    expect(F.formatBps(500)).toBe('5 %');
    expect(F.formatBps(4925)).toBe('49.25 %');
    expect(F.formatPercent(0.5)).toBe('50 %');
  });
  it('toWei', () => {
    expect(F.toWei('0.000069')).toBe(69_000_000_000_000n);
    expect(F.toWei('1')).toBe(10n ** 18n);
  });
});

describe('formatEthBadge', () => {
  it('cuts to 5 decimals without rounding up and names dust', () => {
    expect(F.formatEthBadge(0n)).toBe('0 ETH');
    expect(F.formatEthBadge(5n)).toBe('<0.00001 ETH');
    expect(F.formatEthBadge(639_999_999_999_999n)).toBe('0.00063 ETH');
    expect(F.formatEthBadge(1_500_000_000_000_000_000n)).toBe('1.5 ETH');
    expect(F.formatEthBadge(10_000_000_000_000n, false)).toBe('0.00001');
  });
});
