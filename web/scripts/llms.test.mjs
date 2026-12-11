// The agent guide (public/llms.txt, public/llms-full.txt) must be exactly what scripts/llms.mjs generates from the
// current manifests, ABIs and docs/SPEC.md, must link only to files the site serves, and must be served as plain text
// with CORS by vercel.json. The generator itself throws on any drift; these tests also cover the checks it relies on.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { userInfo, hostname } from 'node:os';
import { buildLlms, checkOutput, forbidden, SITE } from './llms.mjs';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(web, '..');
const pub = (f) => join(web, 'public', f);
const depDir = join(web, 'src', 'generated', 'deployments');
const manifests = Object.fromEntries(readdirSync(depDir).filter((f) => /^\d+\.json$/.test(f)).map((f) => [f, JSON.parse(readFileSync(join(depDir, f), 'utf8'))]));
const FILES = ['llms.txt', 'llms-full.txt', 'robots.txt'];

describe('agent guide (llms.txt)', () => {
  const gen = buildLlms({ web, repo, manifests });

  it('public files are current (run npm run sync)', () => {
    expect(readFileSync(pub('llms.txt'), 'utf8')).toBe(gen.llms);
    expect(readFileSync(pub('llms-full.txt'), 'utf8')).toBe(gen.full);
  });

  it('follows the llms.txt layout: H1, blockquote summary, H2 sections with markdown links', () => {
    const lines = gen.llms.split('\n');
    expect(lines[0]).toBe('# PQuantum');
    expect(lines.find((l) => l.trim())).toBe('# PQuantum');
    expect(lines.filter((l) => /^# /.test(l))).toHaveLength(1);
    expect(lines[2].startsWith('> ')).toBe(true);
    expect(gen.llms).toMatch(/^## /m);
    expect(gen.llms).toContain(`](${SITE}/llms-full.txt)`);
  });

  it('every site file it links to exists in public/', () => {
    for (const text of [gen.llms, gen.full, readFileSync(pub('robots.txt'), 'utf8')]) {
      for (const m of text.matchAll(/https:\/\/pquantum\.xyz\/([^\s)#<,]*)/g)) {
        const path = m[1].replace(/\.$/, '');
        if (!path) continue;
        if (path === 'deployments/1.json' && !manifests['1.json']) continue; // named as "not published yet" on purpose
        expect(existsSync(pub(path)), path).toBe(true);
      }
    }
  });

  it('every deployment address comes from a manifest', () => {
    const known = new Set(Object.values(manifests).flatMap((m) => Object.values(m.addresses).map((a) => a.toLowerCase())));
    known.add('0xca11bde05977b3631167028862be2a173976ca11'); // Multicall3
    known.add('0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'); // test vector miner (a well-known test account)
    known.add('0x00000000000000000000000000000000000c0117'); // test vector collection
    known.add('0x0000000000000000000000000000000000000000');
    for (const text of [gen.llms, gen.full]) for (const m of text.matchAll(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g)) expect(known.has(m[0].toLowerCase()), m[0]).toBe(true);
  });

  it('contains nothing personal, no repository link and no hidden route', () => {
    const me = [userInfo().username, hostname().split('.')[0]].filter((s) => s && s.length > 2).map((s) => s.toLowerCase());
    for (const f of FILES) {
      const text = readFileSync(pub(f), 'utf8');
      expect(forbidden(text), f).toBeNull();
      for (const s of me) expect(text.toLowerCase().includes(s), f).toBe(false);
    }
  });

  it('the output checks reject unknown names and forbidden text', () => {
    const names = new Set(['mint']);
    expect(() => checkOutput({ x: 'call `mint()` then `mintTwice()`' }, names)).toThrow(/mintTwice/);
    expect(() => checkOutput({ x: 'see github.com/x' }, names)).toThrow(/github/);
    expect(() => checkOutput({ x: 'open #/admin' }, names)).toThrow(/admin/);
    expect(() => checkOutput({ x: 'ok `mint(level, serial)`' }, names)).not.toThrow();
  });
});

describe('serving (vercel.json, index.html)', () => {
  const vercel = JSON.parse(readFileSync(join(web, 'vercel.json'), 'utf8'));
  const headersFor = (path) => {
    const re = (src) => new RegExp('^' + src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').split('\\(\\.\\*\\)').join('(.*)') + '$');
    const out = {};
    for (const r of vercel.headers) if (re(r.source).test(path)) for (const h of r.headers) out[h.key.toLowerCase()] = h.value;
    return out;
  };

  it('serves the agent files as plain text with CORS, short caching and the site CSP', () => {
    for (const f of FILES) {
      const h = headersFor('/' + f);
      expect(h['content-type'], f).toBe('text/plain; charset=utf-8');
      expect(h['access-control-allow-origin'], f).toBe('*');
      expect(h['cross-origin-resource-policy'], f).toBe('cross-origin');
      expect(h['cache-control'], f).toMatch(/^public, max-age=\d+/);
      expect(h['content-security-policy'], f).toMatch(/^default-src 'none'/);
      expect(h['x-content-type-options'], f).toBe('nosniff');
    }
  });

  it('has no SPA fallback that could swallow them', () => {
    expect(vercel.rewrites).toBeUndefined();
    expect(vercel.routes).toBeUndefined();
    expect(vercel.redirects).toBeUndefined();
  });

  it('index.html advertises llms.txt', () => {
    expect(readFileSync(join(web, 'index.html'), 'utf8')).toMatch(/<link rel="alternate" type="text\/plain" href="\/llms\.txt"/);
  });
});
