#!/usr/bin/env node
// Serves dist/ the way Vercel does for this project, for local tests: brotli/gzip for compressible files and the
// response headers from vercel.json (CSP and the rest), so the production build can be checked under the exact
// policy that ships. Not used by the build or by Vercel.
//
// Usage: node scripts/serve-dist.mjs [port=4173] [dir=dist] [--no-headers]
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const port = Number(args[0] ?? 4173);
const root = resolve(web, args[1] ?? 'dist');
const useHeaders = !process.argv.includes('--no-headers');
const vercel = useHeaders && existsSync(join(web, 'vercel.json')) ? JSON.parse(readFileSync(join(web, 'vercel.json'), 'utf8')) : {};

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
};
const COMPRESS = new Set(['.html', '.js', '.css', '.json', '.svg', '.wasm', '.txt', '.ttf']);

// Vercel "source" patterns used in vercel.json: literal paths and "(.*)" groups.
const toRe = (src) => new RegExp('^' + src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').split('\\(\\.\\*\\)').join('(.*)') + '$');
const rules = (vercel.headers ?? []).map((r) => ({ re: toRe(r.source), headers: r.headers }));

const cache = new Map();
createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(root, path));
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('not found');
  }
  const ext = extname(file);
  const headers = { 'content-type': TYPES[ext] ?? 'application/octet-stream' };
  for (const r of rules) if (r.re.test(path) || (path.endsWith('/index.html') && r.re.test(path.slice(0, -10)))) for (const h of r.headers) headers[h.key.toLowerCase()] = h.value;
  let body = readFileSync(file);
  const ae = String(req.headers['accept-encoding'] ?? '');
  if (COMPRESS.has(ext)) {
    const key = file + ':' + createHash('sha256').update(body).digest('hex') + (ae.includes('br') ? ':br' : ':gz');
    if (!cache.has(key)) cache.set(key, ae.includes('br') ? brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }) : gzipSync(body, { level: 9 }));
    if (ae.includes('br') || ae.includes('gzip')) {
      body = cache.get(key);
      headers['content-encoding'] = ae.includes('br') ? 'br' : 'gzip';
      headers['vary'] = 'Accept-Encoding';
    }
  }
  headers['content-length'] = String(body.length);
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}).listen(port, '127.0.0.1', () => console.log(`serving ${root} on http://127.0.0.1:${port}/ (${rules.length} header rules)`));
