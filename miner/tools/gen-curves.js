// Throwaway prime-order test curves via the CM method (class-number-1 discriminants).
// NOT the project's curve table (that is curves/table.json, produced elsewhere).
//
// 4p = t^2 + D v^2, #E = p + 1 -/+ t. We need p prime, p = 3 mod 4, and one of the
// two orders prime. The curve y^2 = x^3 + 3k x + 2k with k = j/(1728 - j) has j-invariant j;
// the right twist is picked by checking n*Q == O for a random point Q.
// Every curve is then validated independently (validateInstance: n prime, n*G = O, n > 4 sqrt p).
//
// usage: node tools/gen-curves.js [out.json]

import { writeFileSync } from 'node:fs';
import { Curve, validateInstance } from '../src/curve.js';
import { mod, modInv, isProbablePrime, randBelow, sqrt3mod4, bitLength, toHex, modPow } from '../src/bigint.js';

const CM = [
  { D: 7n, j: -3375n },
  { D: 11n, j: -32768n },
  { D: 19n, j: -884736n },
  { D: 43n, j: -884736000n },
  { D: 67n, j: -147197952000n },
  { D: 163n, j: -262537412640768000n },
];

function randomPoint(c) {
  for (;;) {
    const x = randBelow(c.p);
    const y = sqrt3mod4(x * x * x + c.a * x + c.b, c.p);
    if (y !== null && y !== 0n) return { x, y };
  }
}

export function genCurve(bits) {
  for (let tries = 0; tries < 1e7; tries++) {
    const { D, j } = CM[tries % CM.length];
    // pick v, t so that p = (t^2 + D v^2)/4 has `bits` bits
    const vb = Math.max(1, Math.floor(bits / 2) - 4);
    const v = (1n << BigInt(vb - 1)) + randBelow(1n << BigInt(vb - 1));
    const tmax = 1n << BigInt(Math.floor(bits / 2) + 1);
    let t = randBelow(tmax);
    if ((t & 1n) !== (v & 1n)) t += 1n; // t = v mod 2 so that 4 | t^2 + D v^2 (D = 3 mod 4)
    const num = t * t + D * v * v;
    if (num % 4n !== 0n) continue;
    const p = num / 4n;
    if (bitLength(p) !== bits || p % 4n !== 3n || p < 1000n) continue;
    if (!isProbablePrime(p)) continue;
    const k = mod(j * modInv(mod(1728n - j, p), p), p);
    for (const n of [p + 1n - t, p + 1n + t]) {
      if (n === p || !isProbablePrime(n)) continue;
      // random isomorphism (a u^4, b u^6) for variety, then try curve and its quadratic twist
      const u = 1n + randBelow(p - 1n);
      let a = mod(3n * k * modPow(u, 4n, p), p), b = mod(2n * k * modPow(u, 6n, p), p);
      for (let tw = 0; tw < 2; tw++) {
        if (tw === 1) {
          let c;
          do c = 2n + randBelow(p - 2n); while (sqrt3mod4(c, p) !== null);
          a = mod(a * c * c, p);
          b = mod(b * c * c * c, p);
        }
        const cv = new Curve({ p, a, b });
        const G = randomPoint(cv);
        if (cv.mul(n, G) !== null) continue;
        const kk = 1n + randBelow(n - 1n);
        const P = cv.mul(kk, G);
        const inst = { p, a, b, gx: G.x, gy: G.y, n, px: P.x, py: P.y };
        try { validateInstance(inst); } catch { continue; }
        return { bits, D: Number(D), ...Object.fromEntries(Object.entries(inst).map(([q, x]) => [q, toHex(x)])), k: toHex(kk) };
      }
    }
  }
  throw new Error('no curve found');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] ?? new URL('../testdata/curves.json', import.meta.url).pathname;
  const sizes = [];
  for (let b = 12; b <= 128; b += 2) sizes.push(b);
  sizes.push(160, 192, 224, 256);
  const curves = sizes.map((b) => { const c = genCurve(b); process.stdout.write(`${b} `); return c; });
  writeFileSync(out, JSON.stringify({ note: 'Throwaway CM test curves for the miner. Not the project curve table.', curves }, null, 1));
  console.log('\nwrote', out);
}
