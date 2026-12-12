#!/usr/bin/env node
// Renders the social cards (Open Graph / X summary_large_image), 1200 x 630: public/og.png for the coming-soon page
// (label SOON) and public/og-app.png for the full site (label MAINNET; no SOON anywhere). Both in the brand style
// of brand/x/post-announcement-1600x900.svg: Ink ground, IBM Plex Mono (the TTFs in brand/fonts, embedded), the mark
// on its 7 x 7 field, one Lock-red label besides the lock point. Uses the installed Google Chrome through puppeteer-core.
// Not part of the build; rerun after changing the copy:  node scripts/og-image.mjs   (writes both files)
import puppeteer from 'puppeteer-core';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const fonts = join(web, '..', 'brand', 'fonts');
const W = 1200, H = 630;
const C = { ink: '#0C0D0F', rule: '#2C2F34', ash: '#8D9196', paper: '#EDE9DF', lock: '#FF4F2B' };
const face = (w, file) => `@font-face{font-family:'IBM Plex Mono';font-weight:${w};src:url(data:font/ttf;base64,${readFileSync(join(fonts, file)).toString('base64')}) format('truetype');}`;

// The mark: the points of y² = x³ − 3x + 6 over F_7, columns x = 0..6, rows y = +3..−3 (brand/README.txt).
// [column, row] from the top-left of the 7 x 7 field; the last one is the lock point.
const POINTS = [[0, 5], [0, 1], [1, 4], [1, 2], [3, 6], [3, 0], [4, 5], [4, 1], [5, 4], [5, 2]];
function field(x0, y0, cell) {
  let s = '';
  for (let c = 0; c < 7; c++) for (let r = 0; r < 7; r++) {
    const i = POINTS.findIndex(([pc, pr]) => pc === c && pr === r);
    if (i < 0) s += `<rect x="${x0 + c * cell + cell / 2 - 3}" y="${y0 + r * cell + cell / 2 - 3}" width="6" height="6" fill="${C.rule}"/>`;
    else s += `<rect x="${x0 + c * cell}" y="${y0 + r * cell}" width="${cell}" height="${cell}" fill="${i === POINTS.length - 1 ? C.lock : C.paper}"/>`;
  }
  return s;
}

const svgFor = (label) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="${C.ink}"/>
  <text x="72" y="88" font-size="20" font-weight="600" fill="${C.paper}" letter-spacing="0.12em">PQUANTUM</text>
  <text x="1128" y="88" font-size="20" font-weight="500" fill="${C.lock}" text-anchor="end" letter-spacing="0.12em">${label}</text>
  <rect x="72" y="118" width="1056" height="2" fill="${C.rule}"/>
  <text x="72" y="256" font-size="80" font-weight="600" fill="${C.paper}" letter-spacing="-0.01em" word-spacing="-0.18em">Break a lock.</text>
  <text x="72" y="350" font-size="80" font-weight="600" fill="${C.paper}" letter-spacing="-0.01em" word-spacing="-0.18em">Mint the proof.</text>
  <text x="72" y="432" font-size="27" font-weight="400" fill="${C.ash}">An NFT collection you mine in your browser.</text>
  <text x="72" y="474" font-size="27" font-weight="400" fill="${C.ash}">Proof of work on Ethereum.</text>
  <g>${field(884, 176, 34)}</g>
  <rect x="72" y="528" width="1056" height="2" fill="${C.rule}"/>
  <text x="72" y="572" font-size="22" font-weight="500" fill="${C.paper}">pquantum.xyz</text>
  <text x="1128" y="572" font-size="22" font-weight="400" fill="${C.ash}" text-anchor="end">@pquantumxyz</text>
</svg>`;

const htmlFor = (label) => `<!doctype html><html><head><style>${face(400, 'IBMPlexMono-Regular.ttf')}${face(500, 'IBMPlexMono-Medium.ttf')}${face(600, 'IBMPlexMono-SemiBold.ttf')}
html,body{margin:0;background:${C.ink}} svg{display:block} text{font-family:'IBM Plex Mono',monospace;font-variant-ligatures:none}</style></head><body>${svgFor(label)}</body></html>`;

const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-first-run'] });
try {
  for (const [file, label] of [['og.png', 'SOON'], ['og-app.png', 'MAINNET']]) {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  await page.setContent(htmlFor(label), { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const ok = await page.evaluate(() => ['400', '500', '600'].every((w) => document.fonts.check(`${w} 20px "IBM Plex Mono"`)));
  if (!ok) throw new Error('fonts did not load');
  const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: W, height: H } });
  const out = join(web, 'public', file);
  writeFileSync(out, png);
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  if (w !== W || h !== H) throw new Error(`${file} is ${w}x${h}, expected ${W}x${H}`);
  console.log(`public/${file} ${w}x${h}, ${png.length} bytes`);
  await page.close();
  }
} finally {
  await browser.close();
}
