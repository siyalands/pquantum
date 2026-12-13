#!/usr/bin/env node
// Launch-readiness check of a BUILT site against a mainnet deployment manifest. It reads files only: nothing is
// built, sent or changed. Exit code 0 = every check passed, 1 = at least one failed, 2 = wrong usage.
//
//   npm run prelaunch                                   manifest ../contracts/integration/deployments/1.json, dist/
//   npm run prelaunch -- --manifest <file> --dist <dir> [--csp <vercel.json>] [--rehearsal-rpc <https origin>]
//
// What must hold for a launch build:
//   manifest   chain id 1, the ownerless contracts (testnetVariants false, no sweeper), the SPEC difficulty
//              constants, complete addresses
//   mode       the full site, not the coming-soon page; the social card is the one without SOON
//   published  dist/deployments holds this manifest and no other; dist/abi holds no testnet ABI
//   bundle     every contract address of the manifest is in the JavaScript; no other deployment is
//   wording    no "Sepolia" anywhere; "testnet" only as the manifest field names the code reads
//   llms       llms.txt and llms-full.txt exist, name the addresses and say that mainnet is deployed
//   CSP        connect-src allows every mainnet RPC endpoint the bundle uses; nothing local
//   privacy    no user name, host name, home directory, local path, repository link or e-mail address in any file
//
// --rehearsal-rpc allows ONE extra RPC origin (the https alias of a local fork in an end-to-end rehearsal build).
// A build checked with it is not a launch build, and the summary says so.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { hostname, userInfo, homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
if (process.argv.includes('--help')) { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 22).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }
const manifestPath = resolve(arg('manifest') ?? join(web, '..', 'contracts', 'integration', 'deployments', '1.json'));
const dist = resolve(arg('dist') ?? join(web, 'dist'));
const cspPath = resolve(arg('csp') ?? join(web, 'vercel.json'));
const rehearsalRpc = arg('rehearsal-rpc');
if (rehearsalRpc && !/^https:\/\/[a-z0-9.-]+$/.test(rehearsalRpc)) { console.error('prelaunch: --rehearsal-rpc takes an https origin'); process.exit(2); }

const rows = [];
const check = (group, what, ok, detail = '') => { rows.push({ group, what, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${what}${detail ? ` :: ${detail}` : ''}`); };
const warnings = [];
const warn = (text) => { warnings.push(text); console.log(`NOTE  ${text}`); };
const finish = () => {
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\nprelaunch: ${rows.length - failed} passed, ${failed} failed${warnings.length ? `, ${warnings.length} note(s)` : ''}${rehearsalRpc ? ' (REHEARSAL build: a fork RPC origin was allowed; this is not a launch build)' : ''}`);
  console.log(failed ? 'NOT READY.' : rehearsalRpc ? 'Rehearsal build is consistent.' : 'READY.');
  process.exit(failed ? 1 : 0);
};

// ------------------------------------------------------------------------------------------------ manifest
if (!existsSync(manifestPath)) { check('manifest', 'the manifest exists', false, 'no file at the given path (default: contracts/integration/deployments/1.json)'); finish(); }
let m;
try { m = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch (e) { check('manifest', 'the manifest is JSON', false, String(e.message)); finish(); }
const isAddr = (a) => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a) && !/^0x0{40}$/.test(a);
const A = m.addresses ?? {};
const CONTRACTS = ['collection', 'hook', 'token', 'renderer'];
check('manifest', 'chain id 1 (Ethereum mainnet)', m.chainId === 1, `chainId ${m.chainId}`);
check('manifest', 'the ownerless contracts: testnetVariants is false and there is no sweeper', m.testnetVariants === false && (A.sweeper === undefined || /^0x0{40}$/.test(A.sweeper)), `testnetVariants ${m.testnetVariants}${A.sweeper ? `, sweeper ${A.sweeper}` : ''}`);
check('manifest', 'addresses: collection, hook, token, renderer, deployer, project, poolManager, weth', [...CONTRACTS, 'deployer', 'project', 'poolManager', 'weth'].every((k) => isAddr(A[k])), [...CONTRACTS, 'deployer', 'project', 'poolManager', 'weth'].filter((k) => !isAddr(A[k])).join(', '));
const K = m.constants ?? {};
check('manifest', 'difficulty as in the SPEC: START_BITS 54, LAUNCH_BITS 86', K.startBits === 54 && K.launchBits === 86, `startBits ${K.startBits}, launchBits ${K.launchBits}`);
check('manifest', 'MINT_START is set', Number.isInteger(K.mintStart) && K.mintStart > 1_700_000_000, K.mintStart ? `${K.mintStart} = ${new Date(K.mintStart * 1000).toISOString()}` : 'missing');

// ------------------------------------------------------------------------------------------------ dist
if (!existsSync(join(dist, 'index.html'))) { check('mode', 'a built site exists', false, 'no index.html in the dist directory; build first'); finish(); }
const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(dist);
const TEXT = /\.(html|js|mjs|css|json|txt|svg|xml|map|webmanifest)$/;
const texts = files.filter((f) => TEXT.test(f)).map((f) => ({ file: relative(dist, f), text: readFileSync(f, 'utf8') }));
const js = texts.filter((t) => t.file.endsWith('.js'));
const allJs = js.map((t) => t.text).join('\n');
const index = readFileSync(join(dist, 'index.html'), 'utf8');
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const has = (f) => existsSync(join(dist, f));

check('mode', 'the full site, not the coming-soon page', has('llms.txt') && has('deployments') && has('abi') && !/\bSoon\b/i.test(index), /\bSoon\b/i.test(index) ? 'index.html is the coming-soon page: set "siteMode": "app" in site.config.json' : '');
const ogMeta = /property="og:image" content="([^"]+)"/.exec(index)?.[1] ?? '';
check('mode', 'social card: the meta tags point to og-app.png, and og.png (cached links) is the same card without SOON', ogMeta === 'https://pquantum.xyz/og-app.png' && has('og-app.png') && has('og.png') && sha(join(dist, 'og.png')) === sha(join(dist, 'og-app.png')), ogMeta);
check('mode', 'robots.txt allows crawling and names the llms files', has('robots.txt') && /Allow: \//.test(readFileSync(join(dist, 'robots.txt'), 'utf8')) && /llms\.txt/.test(readFileSync(join(dist, 'robots.txt'), 'utf8')));

// ------------------------------------------------------------------------------------------------ published set
const deps = has('deployments') ? readdirSync(join(dist, 'deployments')).sort() : [];
const published = deps.includes('1.json') ? JSON.parse(readFileSync(join(dist, 'deployments', '1.json'), 'utf8')) : null;
check('published', 'dist/deployments holds 1.json and nothing else', deps.join(',') === '1.json', deps.join(', ') || 'empty');
check('published', 'dist/deployments/1.json is this manifest', !!published && JSON.stringify(published) === JSON.stringify(m), published ? '' : 'missing');
const abis = has('abi') ? readdirSync(join(dist, 'abi')).sort() : [];
check('published', 'dist/abi: Collection, Hook, Renderer, Token and no testnet ABI', ['Collection.json', 'Hook.json', 'Renderer.json', 'Token.json'].every((f) => abis.includes(f)) && !abis.some((f) => /testnet/i.test(f)), abis.join(', '));

// ------------------------------------------------------------------------------------------------ bundle
const low = allJs.toLowerCase();
const missing = CONTRACTS.filter((k) => isAddr(A[k]) && !low.includes(A[k].toLowerCase()));
check('bundle', 'the JavaScript contains the collection, hook, token and renderer addresses of the manifest', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : CONTRACTS.map((k) => `${k} ${A[k]}`).join(', '));
// The file name of a manifest the build dropped stays behind as a key with the value null (config/manifests.ts);
// that is a name, not a deployment, so it is taken out before the search.
const jsNoDropped = allJs.replace(/"[^"]*generated\/deployments\/\d+\.json":\s*null/g, '');
check('bundle', 'no other deployment is bundled (no chain id 11155111)', !/11155111/.test(jsNoDropped) && !texts.some((t) => t.file !== 'deployments/1.json' && /"chainId":\s*11155111/.test(t.text)));

// ------------------------------------------------------------------------------------------------ wording
// "testnet" may appear only as an identifier the code reads from the network table and the manifest.
const stripIdentifiers = (s) => s.replace(/testnetVariants/g, '').replace(/\.testnet\b/g, '').replace(/\btestnet\s*:/g, '').replace(/"testnet"\s*:/g, '');
const around = (s, i) => s.slice(Math.max(0, i - 40), i + 50).replace(/\s+/g, ' ');
const sepolia = texts.flatMap((t) => { const i = t.text.search(/sepolia/i); return i >= 0 ? [`${t.file}: …${around(t.text, i)}…`] : []; });
check('wording', 'no "Sepolia" in any file of the build', sepolia.length === 0, sepolia.slice(0, 3).join(' | '));
const testnet = texts.flatMap((t) => { const s = stripIdentifiers(t.text); const i = s.search(/testnet/i); return i >= 0 ? [`${t.file}: …${around(s, i)}…`] : []; });
check('wording', 'no "testnet" wording (only the field names testnet / testnetVariants)', testnet.length === 0, testnet.slice(0, 3).join(' | '));
// ("sweeper" alone is a manifest field name; the caveat texts are what must be gone)
const caveat = /unaudited|can be swept|can sweep|sweep\(\)|test deployment/i;
check('wording', 'no testnet caveat left in the pages ("unaudited", sweep wording)', !caveat.test(allJs), around(allJs, Math.max(0, allJs.search(caveat))).slice(0, caveat.test(allJs) ? 90 : 0));

// ------------------------------------------------------------------------------------------------ llms
{
  const short = has('llms.txt') ? readFileSync(join(dist, 'llms.txt'), 'utf8') : '';
  const full = has('llms-full.txt') ? readFileSync(join(dist, 'llms-full.txt'), 'utf8') : '';
  const said = /Ethereum mainnet \(chain id 1\): deployed/;
  check('llms', 'llms.txt: generated, says mainnet is deployed and links the manifest', said.test(short) && short.includes('https://pquantum.xyz/deployments/1.json'), short ? '' : 'missing');
  const lacks = CONTRACTS.filter((k) => isAddr(A[k]) && !full.includes(A[k]));
  check('llms', 'llms-full.txt: generated, says mainnet is deployed and names the contract addresses', said.test(full) && lacks.length === 0, !full ? 'missing' : lacks.length ? `missing: ${lacks.join(', ')}` : '');
}

// ------------------------------------------------------------------------------------------------ CSP
{
  let connect = [];
  try {
    const v = JSON.parse(readFileSync(cspPath, 'utf8'));
    const csp = v.headers.flatMap((h) => h.headers).find((h) => /^content-security-policy$/i.test(h.key)).value;
    connect = /connect-src ([^;]+)/.exec(csp)[1].trim().split(/\s+/).filter((x) => x !== "'self'");
  } catch { /* reported below */ }
  const endpoints = JSON.parse(readFileSync(join(web, 'src', 'config', 'rpc-endpoints.json'), 'utf8')).chains;
  const mainnet = [...new Set((endpoints['1'] ?? []).map((e) => new URL(e.url).origin))];
  const others = new Set(Object.entries(endpoints).filter(([id]) => id !== '1').flatMap(([, list]) => list.map((e) => new URL(e.url).origin)));
  const used = mainnet.filter((o) => allJs.includes(o));
  check('csp', 'the bundle uses at least 4 mainnet RPC endpoints of the checked list', used.length >= 4, `${used.length} of ${mainnet.length}`);
  check('csp', 'connect-src allows every mainnet RPC origin the bundle uses', connect.length > 0 && used.every((o) => connect.includes(o)), used.filter((o) => !connect.includes(o)).join(', '));
  const local = (s) => /localhost|127\.0\.0\.1|\[::1\]|\.local\b|\.test\b/.test(s);
  const strange = connect.filter((o) => !mainnet.includes(o) && !others.has(o));
  const localInCsp = connect.filter(local).filter((o) => o !== rehearsalRpc);
  check('csp', 'connect-src has no local or plain-http origin', localInCsp.length === 0 && connect.every((o) => o.startsWith('https://')), localInCsp.join(', '));
  const localInJs = [...new Set(allJs.match(/https?:\/\/(?:[a-z0-9-]+\.)*(?:localhost|127\.0\.0\.1)[^"'`\s)]*/g) ?? [])].filter((u) => !rehearsalRpc || !u.startsWith(rehearsalRpc));
  check('csp', 'the bundle reads no local RPC', localInJs.length === 0, localInJs.slice(0, 3).join(', '));
  for (const o of strange.filter((x) => x !== rehearsalRpc && !local(x))) {
    if (allJs.includes(o)) console.log(`NOTE  connect-src and the bundle both name ${o}: a dedicated RPC added by VITE_RPC_URLS_1.`);
    else warn(`connect-src allows ${o}, which the bundle does not use.`);
  }
  const unusedTestnet = connect.filter((o) => others.has(o) && !mainnet.includes(o) && !allJs.includes(o));
  if (unusedTestnet.length) warn(`connect-src still allows ${unusedTestnet.length} testnet RPC origin(s) the mainnet bundle never calls (${unusedTestnet.join(', ')}). Harmless; remove them from vercel.json when Sepolia is retired.`);
}

// ------------------------------------------------------------------------------------------------ privacy
{
  // Derived from this machine at run time; nothing personal is written in this file.
  const needles = new Map();
  const add = (label, v) => { if (typeof v === 'string' && v.trim().length >= 4) needles.set(v.trim().toLowerCase(), label); };
  try { add('the user name of this machine', userInfo().username); } catch { /* none */ }
  add('the host name of this machine', hostname().split('.')[0]);
  add('the home directory', homedir());
  const git = (...a) => { const r = spawnSync('git', a, { cwd: web, encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : ''; };
  add('the git e-mail address', git('config', 'user.email'));
  const gitName = git('config', 'user.name');
  if (gitName && !/^pquantum$/i.test(gitName)) add('the git user name', gitName);
  const remote = git('remote', 'get-url', 'origin');
  const owner = /[:/]([^/:]+)\/[^/]+?(?:\.git)?$/.exec(remote)?.[1];
  if (owner && !/^pquantum/i.test(owner)) add('the owner of the git remote', owner);
  if (remote) add('the git remote', remote.replace(/^https?:\/\//, '').replace(/^git@/, '').replace(/\.git$/, '').replace(':', '/'));
  const hits = [];
  for (const t of texts) {
    const l = t.text.toLowerCase();
    for (const [needle, label] of needles) if (l.includes(needle)) hits.push(`${t.file}: ${label}`);
  }
  check('privacy', 'no user name, host name, home directory, git identity or remote of this machine in any file', hits.length === 0, [...new Set(hits)].slice(0, 4).join(' | '));
  const paths = texts.flatMap((t) => (t.text.match(/(?:\/Users\/|\/home\/|[A-Z]:\\\\?Users\\\\?)[A-Za-z0-9._-]+/g) ?? []).map((x) => `${t.file}: ${x.replace(/[A-Za-z0-9._-]+$/, '<name>')}`));
  check('privacy', 'no local path (/Users/…, /home/…, C:\\Users\\…)', paths.length === 0, [...new Set(paths)].slice(0, 3).join(' | '));
  const repo = texts.flatMap((t) => (t.text.match(/(?:github|gitlab|bitbucket)\.(?:com|org)\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]*pquantum[A-Za-z0-9_.-]*/gi) ?? []).map((x) => `${t.file}: ${x}`));
  const page = texts.filter((t) => t.file === 'index.html' || t.file.endsWith('.txt')).flatMap((t) => (t.text.match(/https?:\/\/(?:www\.)?(?:github|gitlab|bitbucket)\.[a-z]+[^\s"'<)]*/gi) ?? []).map((x) => `${t.file}: ${x}`));
  check('privacy', 'no link to a PQuantum repository; no repository link at all in index.html and the text files', repo.length === 0 && page.length === 0, [...new Set([...repo, ...page])].slice(0, 3).join(' | '));
  // e-mail addresses: none belongs on the site. Library text that only looks like one is listed here explicitly.
  const mails = texts.flatMap((t) => (t.text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[a-z]{2,}\b/g) ?? []).filter((x) => !/@(?:[0-9]|.*\.(?:js|ts|json|png|svg)$)/.test(x)).map((x) => `${t.file}: ${x}`));
  check('privacy', 'no e-mail address', mails.length === 0, [...new Set(mails)].slice(0, 3).join(' | '));
  check('privacy', 'no source maps and no .env file in the build', !files.some((f) => /\.map$/.test(f) || /^\.env/.test(basename(f))), files.filter((f) => /\.map$/.test(f) || /^\.env/.test(basename(f))).map((f) => relative(dist, f)).slice(0, 3).join(', '));
}

finish();
