// "Break a lock" on the coming-soon page: buttons, the terminal screen and the share link. The miner is loaded
// with a dynamic import of ./trial on the first click, never before. The screen always has the same number of
// lines and the buttons sit in a fixed-height row, so nothing on the page moves (no layout shift).
import { formatCount, formatSeconds, shareUrl } from './share';
import type { Trial, TrialEvent, TrialResult } from './trial';

const LINES = 8; // lines on the screen in every state (the toy demo has 8)

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
const short = (x: bigint) => {
  const h = x.toString(16);
  return h.length <= 8 ? `0x${h}` : `0x${h.slice(0, 4)}…${h.slice(-4)}`;
};
const perSecond = (rate: number) => (rate >= 1e6 ? `${(rate / 1e6).toFixed(1)} million per second` : `${formatCount(rate)} per second`);
const row = (label: string, value: string) => `${label.padEnd(7, ' ')}${value}`;

export function setupTrial(stopDemo: () => void): void {
  const screen = $<HTMLPreElement>('screen');
  const go = $<HTMLButtonElement>('go');
  const stop = $<HTMLButtonElement>('stop');
  const share = $<HTMLAnchorElement>('share');
  const barL = $('bar-l');
  const barR = $('bar-r');
  const live = $('live');
  if (!screen || !go || !stop || !share || !barL || !barR || !live) return;

  let trial: Trial | null = null;
  let bits = 0;
  let ticker = 0;
  let last: TrialEvent | null = null;
  let phase = 'deriving the lock';
  let engine = '';

  const paint = (lines: string[], hiLast = false) => {
    const out = lines.slice(0, LINES);
    while (out.length < LINES) out.push('');
    screen.textContent = '';
    out.forEach((l, i) => {
      const s = document.createElement('span');
      if (i === 0) s.className = 'dim';
      else if (hiLast && i === lines.length - 1) s.className = 'hi';
      s.textContent = l;
      screen.append(s, i < LINES - 1 ? '\n' : '');
    });
  };
  const buttons = (state: 'idle' | 'running' | 'done' | 'error') => {
    go.hidden = state === 'running';
    go.textContent = state === 'idle' ? 'Break a lock' : state === 'error' ? 'Try again' : 'Break another';
    stop.hidden = state !== 'running';
    share.hidden = state !== 'done';
  };
  const header = () => `$ pq trial --bits ${bits}`;

  const paintRunning = () => {
    if (!trial) return;
    const t = trial.elapsedMs();
    const lines = [header(), row('lock', `${bits}-bit trial lock`), row('from', 'a random value, this tab only')];
    if (last?.kind === 'solve') {
      lines.push(row('curve', 'prime order found'), row('steps', `${formatCount(last.ops)} curve ops`), row('rate', perSecond(last.rate)));
    } else {
      lines.push(row('curve', last?.kind === 'search' ? `testing curves, ${last.tried} tried` : 'deriving'), row('steps', '–'), row('rate', '–'));
    }
    lines.push(row('time', formatSeconds(t)), row('status', document.hidden ? 'paused, tab hidden' : phase));
    paint(lines);
  };

  const showResult = (r: TrialResult) => {
    paint([
      header(),
      row('lock', `${r.bits}-bit trial lock, counter ${r.counter}`),
      row('P', `(${short(r.px)}, ${short(r.py)})`),
      row('k', short(r.k)),
      row('steps', `${formatCount(r.ops)} curve ops`),
      row('rate', perSecond(r.rate)),
      row('time', formatSeconds(r.activeMs)),
      row('check', 'k·G = P, verified'),
    ], true);
    barR.textContent = engine ? `broken · ${engine}` : 'broken';
    share.href = shareUrl(r.bits, r.activeMs);
    live.textContent = `Lock broken: ${r.bits} bits in ${formatSeconds(r.activeMs)}, ${formatCount(r.ops)} curve operations, k·G = P verified.`;
    buttons('done');
  };

  const showError = (message: string, cancelled: boolean) => {
    paint([
      header(),
      row('lock', `${bits}-bit trial lock`),
      row('status', cancelled ? 'cancelled' : 'stopped'),
      ...(cancelled ? [] : [row('why', message.slice(0, 60))]),
      row('note', 'nothing was stored or sent'),
    ]);
    barR.textContent = cancelled ? 'cancelled' : 'error';
    live.textContent = cancelled ? 'Cancelled.' : `The trial stopped: ${message}`;
    buttons(cancelled ? 'done' : 'error');
    if (cancelled) share.hidden = true;
  };

  const onVisibility = () => {
    if (!trial) return;
    if (document.hidden) trial.pause();
    else trial.resume();
    paintRunning();
  };

  const end = () => {
    clearInterval(ticker);
    ticker = 0;
    trial = null;
    document.removeEventListener('visibilitychange', onVisibility);
  };

  go.addEventListener('click', async () => {
    if (trial) return;
    stopDemo();
    buttons('running');
    last = null;
    engine = '';
    phase = 'loading the miner';
    barL.textContent = 'trial lock';
    barR.textContent = 'running';
    if (typeof Worker === 'undefined') {
      bits = bits || 56;
      showError('this browser cannot run Web Workers', false);
      return;
    }
    let mod: typeof import('./trial');
    try {
      mod = await import('./trial');
    } catch {
      showError('the miner could not be loaded', false);
      return;
    }
    bits = mod.TRIAL_BITS;
    barL.textContent = `trial lock · ${bits} bits`;
    const t = new mod.Trial(mod.randomSeed(), {
      onEvent: (e) => {
        if (e.kind === 'engine') {
          engine = e.engine === 'js' ? 'js (no WebAssembly)' : e.engine;
          barR.textContent = engine;
          return;
        }
        last = e;
        phase = e.kind === 'search' ? 'finding the curve' : 'breaking';
      },
    });
    trial = t;
    phase = 'deriving the lock';
    live.textContent = `Breaking a ${bits}-bit trial lock.`;
    paintRunning();
    ticker = window.setInterval(paintRunning, 250);
    document.addEventListener('visibilitychange', onVisibility);
    if (document.hidden) t.pause();
    try {
      const r = await t.run();
      end();
      showResult(r);
    } catch (e) {
      end();
      showError(e instanceof Error ? e.message : String(e), e instanceof mod.TrialCancelled);
    }
  });

  stop.addEventListener('click', () => trial?.cancel());
}
