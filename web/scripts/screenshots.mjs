#!/usr/bin/env node
// Full-page screenshots of every page at desktop (1440) and mobile (390) widths with the installed Google Chrome
// (puppeteer-core, a throwaway profile, no wallet). Usage: node scripts/screenshots.mjs [base-url] [only-name]
// Default base URL: http://localhost:5179/ (`npx vite --port 5179`). Writes screenshots/<width>-<page>.png.
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = process.argv[2] || 'http://localhost:5179/';
const only = process.argv[3];
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots');
mkdirSync(out, { recursive: true });
const pages = [['home', '/'], ['mine', '/mine'], ['collection', '/collection'], ['nft-1', '/nft/1'], ['mynfts', '/collection/mine'], ['token', '/token'], ['docs', '/docs'], ['notfound', '/nope']];
const sizes = [['desktop', 1440, 900, false], ['mobile', 390, 844, true]];

const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-first-run'] });
try {
  for (const [name, path] of pages) {
    if (only && name !== only) continue;
    for (const [label, w, h, mobile] of sizes) {
      const page = await browser.newPage();
      await page.setViewport({ width: w, height: h, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
      await page.goto(base + '#' + path, { waitUntil: 'networkidle0', timeout: 60000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 2500));
      const file = join(out, `${label}-${name}.png`);
      await page.screenshot({ path: file, fullPage: true });
      console.log(file);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
