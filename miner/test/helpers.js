import { readFileSync } from 'node:fs';
export const curves = JSON.parse(readFileSync(new URL('../testdata/curves.json', import.meta.url))).curves;
export const curve = (bits) => curves.find((c) => c.bits === bits);
