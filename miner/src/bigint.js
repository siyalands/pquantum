// BigInt helpers shared by the reference implementation, tests and tools.

export const mod = (a, m) => {
  const r = a % m;
  return r < 0n ? r + m : r;
};

export function modPow(b, e, m) {
  let r = 1n;
  b = mod(b, m);
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}

export function modInv(a, m) {
  let [r0, r1] = [mod(a, m), m];
  let [s0, s1] = [1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  if (r0 !== 1n) throw new Error('not invertible');
  return mod(s0, m);
}

export function bitLength(x) {
  return x === 0n ? 0 : x.toString(2).length;
}

export function isqrt(n) {
  if (n < 2n) return n;
  let x = 1n << BigInt((bitLength(n) >> 1) + 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

const SMALL_PRIMES = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n, 43n, 47n];

export function isProbablePrime(n, extraRounds = 16) {
  if (n < 2n) return false;
  for (const q of SMALL_PRIMES) {
    if (n === q) return true;
    if (n % q === 0n) return false;
  }
  let d = n - 1n;
  let s = 0;
  while ((d & 1n) === 0n) {
    d >>= 1n;
    s++;
  }
  const bases = SMALL_PRIMES.slice(0, 13); // deterministic below 3.3e24
  for (let i = 0; i < extraRounds; i++) bases.push(2n + randBelow(n - 3n));
  outer: for (const a of bases) {
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    for (let r = 1; r < s; r++) {
      x = (x * x) % n;
      if (x === n - 1n) continue outer;
    }
    return false;
  }
  return true;
}

export function randBelow(n) {
  if (n <= 0n) throw new Error('randBelow: n must be positive');
  const bytes = Math.ceil(bitLength(n) / 8) + 8;
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  let x = 0n;
  for (const b of buf) x = (x << 8n) | BigInt(b);
  return x % n; // 64 extra bits: bias < 2^-64
}

/** Square root mod p for p = 3 mod 4; returns null if a is not a square. */
export function sqrt3mod4(a, p) {
  a = mod(a, p);
  const y = modPow(a, (p + 1n) / 4n, p);
  return (y * y) % p === a ? y : null;
}

export function toLimbs(x, L, out = new Uint32Array(L), off = 0) {
  for (let i = 0; i < L; i++) {
    out[off + i] = Number(x & 0xffffffffn);
    x >>= 32n;
  }
  if (x !== 0n) throw new Error('value does not fit in limbs');
  return out;
}

export function fromLimbs(arr, off, L) {
  let x = 0n;
  for (let i = L - 1; i >= 0; i--) x = (x << 32n) | BigInt(arr[off + i]);
  return x;
}

export const toHex = (x) => '0x' + x.toString(16);

export function toBig(v) {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') return BigInt(v);
  if (typeof v === 'string') return BigInt(v.trim());
  throw new Error('cannot convert to BigInt: ' + v);
}

export function be32(x) {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}

export function bytesToBig(bytes) {
  let x = 0n;
  for (const b of bytes) x = (x << 8n) | BigInt(b);
  return x;
}
