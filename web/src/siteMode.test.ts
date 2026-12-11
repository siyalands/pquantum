import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { APP_ONLY_PUBLIC, ENTRY, resolveSiteMode, SOON_ROBOTS } from './siteMode';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('resolveSiteMode', () => {
  it('defaults to soon for production builds and app for the dev server', () => {
    expect(resolveSiteMode(undefined, 'build')).toBe('soon');
    expect(resolveSiteMode('', 'build')).toBe('soon');
    expect(resolveSiteMode('  ', 'build')).toBe('soon');
    expect(resolveSiteMode(undefined, 'serve')).toBe('app');
  });
  it('honours an explicit mode in both commands', () => {
    expect(resolveSiteMode('app', 'build')).toBe('app');
    expect(resolveSiteMode(' APP ', 'build')).toBe('app');
    expect(resolveSiteMode('soon', 'serve')).toBe('soon');
    expect(resolveSiteMode('app', 'serve')).toBe('app');
  });
  it('rejects anything else instead of guessing', () => {
    expect(() => resolveSiteMode('full', 'build')).toThrow(/VITE_SITE_MODE/);
  });
  it('app mode keeps the full site entry', () => {
    expect(ENTRY.app.html).toBe('index.html');
    expect(read('../index.html')).toContain(`src="${ENTRY.app.script}"`);
  });
});

describe('soon page', () => {
  const html = read('./soon/index.html');
  const main = read('./soon/main.ts');
  const css = read('./soon/soon.css');

  it('loads exactly one script, the soon entry', () => {
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    expect(scripts).toEqual([`<script type="module" src="${ENTRY.soon.script}">`]);
  });

  // Static imports (value imports; `import type` is erased) and dynamic import() targets of a module.
  const staticImports = (src: string) =>
    [...src.matchAll(/^\s*import\s+(?!type\b)(?:[^'"]*?from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  const dynamicImports = (src: string) => [...new Set([...src.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]))];
  const ui = read('./soon/ui.ts');
  const share = read('./soon/share.ts');
  const trial = read('./soon/trial.ts');

  it('the soon entry graph is the CSS, the UI and the share helper; the miner only behind a click', () => {
    expect(staticImports(main)).toEqual(['./soon.css', './ui']);
    expect(dynamicImports(main)).toEqual([]);
    expect(staticImports(ui)).toEqual(['./share']);
    expect(dynamicImports(ui)).toEqual(['./trial']);
    expect(staticImports(share)).toEqual([]);
    expect(staticImports(trial)).toEqual(['pq-miner']);
    for (const src of [main, ui, share]) {
      for (const banned of ['react', 'wagmi', 'viem', "'pq-miner'", '../web3', '../lib', '../config', 'fetch(', 'new Worker', 'WebAssembly.']) {
        expect(src).not.toContain(banned);
      }
    }
    expect(css).not.toMatch(/@import/);
  });

  it('states the real trial size in the caption', async () => {
    const { TRIAL_BITS } = await import('./soon/trial');
    expect(html).toContain(`a real ${TRIAL_BITS}-bit trial lock`);
  });

  it('has the social card and no test-deployment details', () => {
    expect(html).toContain('<meta property="og:image" content="https://pquantum.xyz/og.png" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain('href="https://x.com/pquantumxyz"');
    const all = `${html}\n${main}\n${ui}\n${share}\n${trial}\n${css}\n${SOON_ROBOTS}`;
    expect(all).not.toMatch(/testnet|sepolia|github|llms|\/Users\/|vercel|0x[0-9a-f]{40}|\$\s?\d|audit/i);
    expect(all).not.toMatch(/\b20\d\d-\d\d-\d\d\b/);
    expect(html).not.toContain('import.meta.env');
  });

  it('drops the deployment files from dist', () => {
    expect(APP_ONLY_PUBLIC).toEqual(expect.arrayContaining(['llms.txt', 'llms-full.txt', 'abi', 'deployments']));
  });
});

describe('share on X', async () => {
  const { formatCount, formatSeconds, shareText, shareUrl } = await import('./soon/share');
  it('formats measured numbers', () => {
    expect(formatSeconds(4210)).toBe('4.2 s');
    expect(formatSeconds(840)).toBe('0.8 s');
    expect(formatSeconds(99_960)).toBe('100 s');
    expect(formatSeconds(131_600)).toBe('132 s');
    expect(formatCount(231402112)).toBe('231,402,112');
    expect(() => formatSeconds(NaN)).toThrow();
  });
  it('builds the text from bits and time only, URL-encoded for the X intent', () => {
    expect(shareText(56, 4210)).toBe('I broke a 56-bit trial lock in 4.2 s in my browser. @pquantumxyz, soon. https://pquantum.xyz');
    const url = new URL(shareUrl(56, 4210));
    expect(url.origin + url.pathname).toBe('https://x.com/intent/post');
    expect([...url.searchParams.keys()]).toEqual(['text']);
    expect(url.searchParams.get('text')).toBe(shareText(56, 4210));
    expect(shareUrl(56, 4210)).toContain('%40pquantumxyz');
    expect(shareUrl(56, 4210)).not.toMatch(/[ @#&]/);
    expect(() => shareText(56.5, 1000)).toThrow();
  });
});
