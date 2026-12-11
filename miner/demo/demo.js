// Minimal site-side use of the library: one MinerClient, IndexedDB persistence, progress UI.
import { MinerClient, IndexedDbStorage } from '../src/index.js';

const CHAIN_ID = 1;
const COLLECTION = '0x00000000000000000000000000000000000c0117'; // collection of sim/results/lock_vectors.json
const MINER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'; // anvil account 0

const $ = (id) => document.getElementById(id);
$('chain').textContent = CHAIN_ID;
$('coll').textContent = COLLECTION;
$('minerAddr').textContent = MINER;
const log = (s) => { $('log').textContent = `${new Date().toLocaleTimeString()} ${s}\n` + $('log').textContent; };

const params = new URLSearchParams(location.search);
const engine = params.get('engine') ?? localStorage.getItem('pq-demo-engine') ?? 'auto';
$('engine').value = engine;
$('engine').onchange = () => { localStorage.setItem('pq-demo-engine', $('engine').value); location.reload(); };

const storage = new IndexedDbStorage('pq-miner-demo');
const client = new MinerClient({ storage, engine, checkpointMs: 5000, gpu: { minBits: Number(params.get('gpuMinBits') ?? 62) } });
window.client = client; // for poking from the console

$('env').textContent = `threads ${navigator.hardwareConcurrency} · WebGPU ${navigator.gpu ? 'yes' : 'no'} · engine ${engine}`;

const progress = new Map();
const fmt = (s) => (s == null ? '–' : s < 90 ? `${s.toFixed(1)} s` : s < 5400 ? `${(s / 60).toFixed(1)} min` : `${(s / 3600).toFixed(1)} h`);
const rate = (r) => (r >= 1e6 ? `${(r / 1e6).toFixed(1)} M ops/s` : `${(r / 1e3).toFixed(0)} k ops/s`);

function render() {
  const tb = $('jobs');
  tb.innerHTML = '';
  for (const j of client.listJobs()) {
    const p = progress.get(j.id);
    let txt = '';
    if (j.status === 'searching' && p?.phase === 'search') txt = `curve search: counter ${p.counter}, ${p.tried} tried (expect ~${Math.round(p.expectedTried ?? 0)})`;
    else if (j.status === 'solving' && p?.phase === 'solve') txt = `${rate(p.rate)} · ${(100 * p.fraction).toFixed(0)}% of expected work · expected remaining ${fmt(p.etaSeconds)} (90%: ${fmt(p.etaP90Seconds)}) · ${p.engine}`;
    else if (j.lock) txt = `counter ${j.lock.counter}` + (j.rho ? ` · saved ${j.rho.dpCount} DPs, ${(j.rho.ops / 1e6).toFixed(1)} M ops` : '');
    if (j.error) txt += ' ' + j.error;
    const tr = document.createElement('tr');
    tr.innerHTML = `<td class="mono">level ${j.params.level} · serial ${j.params.serial}</td><td>${j.status}</td><td>${txt}</td><td></td>`;
    const td = tr.lastChild;
    const btn = (label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; td.appendChild(b); };
    if (['queued', 'searching', 'solving'].includes(j.status)) btn('pause', () => client.pause(j.id).then(render));
    if (['paused', 'error'].includes(j.status)) btn('resume', () => client.resume(j.id).then(render));
    btn('remove', () => client.remove(j.id).then(render));
    tb.appendChild(tr);
  }
  const sb = $('sols');
  sb.innerHTML = '';
  for (const s of client.listSolutions()) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td class="mono">level ${s.level} serial ${s.serial} counter ${s.counter}<br>n ${s.n}</td><td class="mono">k ${s.k}<br>commit ${s.commit}</td><td class="mono">${s.calldata}</td>`;
    sb.appendChild(tr);
  }
}

client.on('job', (e) => { log(`job ${e.job.params.level}/${e.job.params.serial}: ${e.job.status}`); render(); });
client.on('progress', (e) => { progress.set(e.jobId, e); if (e.done) log(`curve found: counter ${e.counter} after ${e.tried} counters, ${(e.elapsedMs / 1000).toFixed(2)} s`); });
client.on('engine', (e) => log(`engine ${e.engine}${e.reason ? ' (' + e.reason + ')' : ''}`));
client.on('solved', (e) => log(`solved: k = ${e.solution.k} (${(e.solution.elapsedMs / 1000).toFixed(1)} s solving), verified against the reference`));
client.on('error', (e) => log('error: ' + e.error));
setInterval(render, 500);

$('add').onclick = async () => {
  const level = Number($('level').value);
  let serial = BigInt($('serial').value || 0);
  const taken = new Set(client.takenSerials({ chainId: CHAIN_ID, collection: COLLECTION, miner: MINER }).map(String));
  while (taken.has(String(serial))) serial++; // a fresh serial per lock (SPEC 18.5)
  $('serial').value = String(serial + 1n);
  await client.addJob({ chainId: CHAIN_ID, collection: COLLECTION, miner: MINER, level, serial });
  render();
};
$('clear').onclick = async () => {
  for (const j of client.listJobs()) await client.remove(j.id);
  for (const s of client.listSolutions()) await client.removeSolution(s.id);
  render();
};
// save running jobs when the tab goes away (a hard close still keeps the last checkpoint)
addEventListener('pagehide', () => { for (const j of client.listJobs()) if (j.status === 'solving') client.pause(j.id, { keepQueued: true }); });

await client.init();
render();
log('ready');
