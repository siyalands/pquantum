// SPEC 8.1: mint(uint16 level, uint64 serial, uint64 counter, uint256 n, uint256 k), selector 0x20895295.
// Calldata = selector + five 32-byte words (standard ABI, small ints left-padded), 164 bytes.

import { keccak256, bytesToHex, hexToBytes } from './keccak.js';
import { toBig } from './bigint.js';

export const MINT_SIGNATURE = 'mint(uint16,uint64,uint64,uint256,uint256)';
export const MINT_SELECTOR = '0x20895295';

const LIMITS = { level: 16, serial: 64, counter: 64, n: 256, k: 256 };
const FIELDS = ['level', 'serial', 'counter', 'n', 'k'];

/** Selector computed from the signature (equals MINT_SELECTOR; checked by the tests). */
export const mintSelectorFromSignature = () => bytesToHex(keccak256(MINT_SIGNATURE).subarray(0, 4));

/** @returns {string} 0x-prefixed hex calldata, 164 bytes. */
export function encodeMint(fields) {
  let out = MINT_SELECTOR;
  for (const f of FIELDS) {
    if (fields[f] === undefined || fields[f] === null) throw new Error('mint calldata: missing ' + f);
    const v = toBig(fields[f]);
    if (v < 0n || v >= 1n << BigInt(LIMITS[f])) throw new Error(`mint calldata: ${f} does not fit uint${LIMITS[f]}`);
    out += v.toString(16).padStart(64, '0');
  }
  return out;
}

/** Inverse of encodeMint. Returns BigInt fields. */
export function decodeMint(data) {
  const b = hexToBytes(data);
  if (b.length !== 164) throw new Error('mint calldata must be 164 bytes');
  if (bytesToHex(b.subarray(0, 4)) !== MINT_SELECTOR) throw new Error('not a mint call');
  const res = {};
  FIELDS.forEach((f, i) => {
    let x = 0n;
    for (const byte of b.subarray(4 + 32 * i, 36 + 32 * i)) x = (x << 8n) | BigInt(byte);
    if (x >= 1n << BigInt(LIMITS[f])) throw new Error('mint calldata: dirty high bits in ' + f);
    res[f] = x;
  });
  return res;
}
