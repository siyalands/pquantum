// Coming-soon page (VITE_SITE_MODE=soon). The page itself is static HTML (src/soon/index.html) and reads fine
// without this script; this only animates the terminal demo: a toy 10-bit lock on y² = x³ − 3x + 15 over F_1019
// (977 points, prime order) is searched one k at a time until k·G = P, then a new P is drawn.
//
// Static imports: the CSS and ./ui (the trial's buttons and screen). No React, wallet or chain code, and the miner
// only through a dynamic import in ./ui after a click (a unit test checks the import graph).
// Every update rewrites fixed-width text inside fixed lines, so nothing moves (no layout shift). A few curve
// additions per frame (well under 1 ms). Paused while the tab is hidden; with prefers-reduced-motion the solved
// state is shown and nothing animates.
import './soon.css';
import { setupTrial } from './ui';

const P_MOD = 1019;
const A = P_MOD - 3;
const ORDER = 977;
const G: Pt = [100, 371];
const STEPS_PER_FRAME = 6; // about 360 tries per second: a search takes up to ~2.7 s
const HOLD_MS = 3200;

type Pt = [number, number] | null; // null is the point at infinity

const mod = (x: number) => ((x % P_MOD) + P_MOD) % P_MOD;
function inv(x: number) {
  let r = 1, b = mod(x), e = P_MOD - 2;
  while (e > 0) {
    if (e & 1) r = (r * b) % P_MOD;
    b = (b * b) % P_MOD;
    e >>= 1;
  }
  return r;
}
function add(p: Pt, q: Pt): Pt {
  if (!p) return q;
  if (!q) return p;
  if (p[0] === q[0] && mod(p[1] + q[1]) === 0) return null;
  const l = p[0] === q[0] ? mod((3 * p[0] * p[0] + A) * inv(2 * p[1])) : mod((q[1] - p[1]) * inv(q[0] - p[0]));
  const x = mod(l * l - p[0] - q[0]);
  return [x, mod(l * (p[0] - x) - p[1])];
}
function mul(k: number, p: Pt): Pt {
  let r: Pt = null;
  for (let i = 0; i < k; i++) r = add(r, p);
  return r;
}

const el = (id: string) => document.getElementById(id);
const pad = (n: number, w: number) => String(n).padStart(w, ' ');
const nodes = { px: el('px'), py: el('py'), tk: el('tk'), tx: el('tx'), ty: el('ty'), st: el('st') };
const set = (n: HTMLElement | null, text: string) => {
  if (n && n.textContent !== text) n.textContent = text;
};

/** Runs the toy demo; returns a function that ends it for good (the trial then takes over the screen). */
function startDemo(): () => void {
  if (Object.values(nodes).some((n) => !n)) return () => {};
  let halted = false;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let secret = 731;
  let target = mul(secret, G);
  let k = 0;
  let cur: Pt = null;
  let holdUntil = 0;
  let raf = 0;

  const showTarget = () => {
    set(nodes.px, pad(target![0], 4));
    set(nodes.py, pad(target![1], 4));
  };
  const showTry = () => {
    set(nodes.tk, pad(k, 3));
    set(nodes.tx, cur ? pad(cur[0], 4) : '   ∞');
    set(nodes.ty, cur ? pad(cur[1], 4) : '   ∞');
  };
  const newLock = () => {
    secret = 2 + Math.floor(Math.random() * (ORDER - 3));
    target = mul(secret, G);
    k = 0;
    cur = null;
    showTarget();
    showTry();
    set(nodes.st, 'searching…');
  };

  const frame = (t: number) => {
    raf = 0;
    if (holdUntil) {
      if (t < holdUntil) return schedule();
      holdUntil = 0;
      newLock();
      return schedule();
    }
    for (let i = 0; i < STEPS_PER_FRAME; i++) {
      k++;
      cur = add(cur, G);
      if (cur && cur[0] === target![0] && cur[1] === target![1]) {
        showTry();
        set(nodes.st, `broken, k = ${k}`);
        holdUntil = t + HOLD_MS;
        return schedule();
      }
    }
    showTry();
    schedule();
  };
  const schedule = () => {
    if (!halted && !raf && !document.hidden && !reduce.matches) raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  // Reduced motion: leave the solved state from the HTML. Otherwise start a fresh search after a short pause.
  const run = () => {
    if (halted) return;
    if (reduce.matches) {
      stop();
      holdUntil = 0;
      k = secret;
      cur = target;
      showTarget();
      showTry();
      set(nodes.st, `broken, k = ${secret}`);
      return;
    }
    holdUntil = performance.now() + 1200;
    schedule();
  };
  const onVisibility = () => (document.hidden ? stop() : schedule());
  reduce.addEventListener('change', run);
  document.addEventListener('visibilitychange', onVisibility);
  run();
  return () => {
    halted = true;
    stop();
    reduce.removeEventListener('change', run);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

const stopDemo = startDemo();
setupTrial(stopDemo);
