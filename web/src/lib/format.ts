// Formatting rules from brand/copy/voice.txt: "68 bits", "0.000069 ETH" with every decimal the contract uses
// (never rounded), "1,016", "2026-12-11 14:00 UTC", "0x1234…abcd", durations in s / min / h.

const WEI = 10n ** 18n;

/** Thousands separator is a comma. */
export function formatInt(x: bigint | number): string {
  const s = (typeof x === 'number' ? Math.trunc(x) : x).toString();
  const neg = s.startsWith('-');
  const d = neg ? s.slice(1) : s;
  return (neg ? '−' : '') + d.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Exact decimal string of `value / 10^decimals`, trailing zeros removed, integer part grouped. */
export function formatUnitsExact(value: bigint, decimals = 18): string {
  const neg = value < 0n;
  const v = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  const int = v / base;
  const frac = decimals ? (v % base).toString().padStart(decimals, '0').replace(/0+$/, '') : '';
  const s = formatInt(int) + (frac ? '.' + frac : '');
  return (neg ? '−' : '') + s;
}

/** ETH amount, every decimal kept: "0.000069 ETH". */
export const formatEth = (wei: bigint, unit = true) => formatUnitsExact(wei, 18) + (unit ? ' ETH' : '');

/** ETH for a small badge: at most 5 decimals, cut not rounded, "<0.00001" for dust, trailing zeros dropped. */
export function formatEthBadge(wei: bigint, unit = true): string {
  const u = unit ? ' ETH' : '';
  if (wei <= 0n) return '0' + u;
  const step = 10n ** 13n; // 0.00001 ETH
  if (wei < step) return '<0.00001' + u;
  const cut = (wei / step) * step;
  return formatUnitsExact(cut, 18) + u;
}

/**
 * TOKEN amount. Burn rewards and pool sizes can have 18 significant decimals that nobody can read, so this
 * shows up to `maxDecimals` and marks a cut with an ellipsis ("966.666666…"). Never rounds up.
 */
export function formatPQ(base: bigint, maxDecimals = 6, unit = true): string {
  const exact = formatUnitsExact(base, 18);
  const [i, f = ''] = exact.split('.');
  let s = i;
  if (f) s += '.' + (f.length > maxDecimals ? f.slice(0, maxDecimals) + '…' : f);
  return s + (unit ? ' PQ' : '');
}

/** Short wei amounts as ETH but truncated (for dense tables); exact value belongs in a title attribute. */
export function formatEthShort(wei: bigint, maxDecimals = 6): string {
  const exact = formatUnitsExact(wei, 18);
  const [i, f = ''] = exact.split('.');
  if (!f) return `${i} ETH`;
  if (f.length <= maxDecimals) return `${exact} ETH`;
  const cut = f.slice(0, maxDecimals).replace(/0+$/, '');
  if (!cut && i === '0') return `< 0.${'0'.repeat(maxDecimals - 1)}1 ETH`;
  return `${i}${cut ? '.' + cut : ''}… ETH`;
}

export const toWei = (eth: string): bigint => {
  const [i, f = ''] = eth.trim().split('.');
  return BigInt(i || '0') * WEI + BigInt((f + '0'.repeat(18)).slice(0, 18));
};

export const formatBits = (b: number) => `${b} bits`;
export const formatBitsAdj = (b: number) => `${b}-bit`;

/** Controller units as bits with two decimals: 13020 → "54.25". */
export const unitsAsBits = (units: number) => (units / 240).toFixed(2);

/** 0x1234…abcd */
export function shortAddr(a?: string | null): string {
  if (!a) return '';
  return a.length <= 12 ? a : `${a.slice(0, 6)}…${a.slice(-4)}`;
}
export const shortHex = (h: string, head = 10, tail = 8) => (h.length <= head + tail + 1 ? h : `${h.slice(0, head)}…${h.slice(-tail)}`);

/** Durations: "45 s", "12 min", "3.4 h", "5.1 d", "2.3 years". */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '–';
  const s = Math.max(0, seconds);
  if (s < 1) return '< 1 s';
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 90 * 60) return `${Math.round(s / 60)} min`;
  if (s < 36 * 3600) return `${(s / 3600).toFixed(1)} h`;
  if (s < 400 * 86400) return `${(s / 86400).toFixed(1)} d`;
  return `${(s / (365.25 * 86400)).toPrecision(2)} years`;
}

/** Clock-style countdown for short spans: "3:07" or "1:02:03". */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds)) return '–';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const p = (x: number) => String(x).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`;
}

/** "2026-12-11 14:00 UTC" */
export function formatUtc(unixSeconds: number | bigint, withSeconds = false): string {
  const d = new Date(Number(unixSeconds) * 1000);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}${withSeconds ? ':' + p(d.getUTCSeconds()) : ''} UTC`;
}

/** Curve operations per second: "126 M ops/s". */
export function formatRate(opsPerSecond: number | null | undefined): string {
  if (!opsPerSecond || !Number.isFinite(opsPerSecond)) return '–';
  if (opsPerSecond >= 1e9) return `${(opsPerSecond / 1e9).toFixed(2)} G ops/s`;
  if (opsPerSecond >= 1e6) return `${(opsPerSecond / 1e6).toFixed(1)} M ops/s`;
  if (opsPerSecond >= 1e3) return `${Math.round(opsPerSecond / 1e3)} k ops/s`;
  return `${Math.round(opsPerSecond)} ops/s`;
}

/** Work totals: "about 2^27.0 curve operations". */
export const formatWorkLog2 = (ops: number) => `2^${Math.log2(Math.max(ops, 1)).toFixed(1)}`;

export const formatPercent = (fraction: number, digits = 0) => `${(fraction * 100).toFixed(digits)} %`;
export const formatBps = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)} %`;
