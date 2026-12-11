// Share text for the "Break a lock" trial. Pure and dependency-free (unit-tested in src/siteMode.test.ts).
// Only numbers measured by the trial go into the text: the lock size in bits and the time in seconds.

export const SITE_URL = 'https://pquantum.xyz';
export const X_INTENT = 'https://x.com/intent/post';

/** Seconds with one decimal below 100 s, whole seconds above: "4.2 s", "0.8 s", "132 s". */
export function formatSeconds(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) throw new Error('bad duration');
  const s = ms / 1000;
  return s < 99.95 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`;
}

/** Thousands separated by commas: 1,016. */
export function formatCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) throw new Error('bad count');
  return Math.round(n).toLocaleString('en-US');
}

export function shareText(bits: number, ms: number): string {
  if (!Number.isInteger(bits) || bits < 1 || bits > 256) throw new Error('bad bit size');
  return `I broke a ${bits}-bit trial lock in ${formatSeconds(ms)} in my browser. @pquantumxyz, soon. ${SITE_URL}`;
}

export function shareUrl(bits: number, ms: number): string {
  return `${X_INTENT}?text=${encodeURIComponent(shareText(bits, ms))}`;
}
