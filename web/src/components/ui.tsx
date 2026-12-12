import { useEffect, useRef, type ReactNode } from 'react';
import { useSite } from '../state/site';
import { addressUrl, txUrl } from '../config/networks';
import { formatEth, shortAddr } from '../lib/format';
import { failureLabel } from '../lib/txOutcome';
import type { TxState, TxPreview } from '../state/tx';

// ---------------------------------------------------------------- brand mark
// The mark: the 10 points of y² = x³ − 3x + 6 over F₇ (brand/README.txt), 6 cells wide, 7 high, lock point in Lock.
const CELLS: [number, number][] = [[0, 5], [0, 1], [1, 4], [1, 2], [3, 6], [3, 0], [4, 5], [4, 1], [5, 4]];
const LOCK_CELL: [number, number] = [5, 2];

export function Mark({ size = 28, title = 'PQuantum' }: { size?: number; title?: string }) {
  return (
    <svg width={(size * 6) / 7} height={size} viewBox="0 0 6 7" role="img" aria-label={title} shapeRendering="crispEdges">
      {CELLS.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="var(--paper)" />)}
      <rect x={LOCK_CELL[0]} y={LOCK_CELL[1]} width="1" height="1" fill="var(--lock)" />
    </svg>
  );
}

/** The mark on its full 7 × 7 field with idle dots (brand: 96 px and up). */
export function MarkField({ className }: { className?: string }) {
  const on = new Set(CELLS.map(([x, y]) => `${x + 1},${y}`));
  const lock = `${LOCK_CELL[0] + 1},${LOCK_CELL[1]}`;
  const items: ReactNode[] = [];
  for (let x = 0; x < 7; x++)
    for (let y = 0; y < 7; y++) {
      const k = `${x},${y}`;
      if (k === lock) items.push(<rect key={k} x={x * 10} y={y * 10} width="10" height="10" fill="var(--lock)" />);
      else if (on.has(k)) items.push(<rect key={k} x={x * 10} y={y * 10} width="10" height="10" fill="var(--paper)" />);
      else items.push(<rect key={k} x={x * 10 + 4} y={y * 10 + 4} width="2" height="2" fill="var(--rule)" />);
    }
  return (
    <svg className={className} viewBox="-5 -5 80 80" role="img" aria-label="The PQuantum mark: every point of the curve y² = x³ − 3x + 6 over the field of 7 elements, with the lock point in red" shapeRendering="crispEdges">
      {items}
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="brand-word" aria-hidden="true">
      <b>PQ</b>uantum
    </span>
  );
}

// ---------------------------------------------------------------- small pieces
export function Skeleton({ w = '6ch' }: { w?: string }) {
  return <span className="skeleton" style={{ minWidth: w }} aria-hidden="true" />;
}

export function Stat({ label, value, sub, accent, loading }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean; loading?: boolean }) {
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <span className={`figure${accent ? ' accent' : ''}`}>{loading ? <Skeleton w="5ch" /> : value}</span>
      {sub || loading ? <span className="sub">{loading ? <Skeleton w="12ch" /> : sub}</span> : null}
    </div>
  );
}

export function AddressLink({ address, full = false }: { address: string; full?: boolean }) {
  const d = useSite();
  return (
    <a href={addressUrl(d.network, address)} target="_blank" rel="noreferrer" className="mono break" title={address}>
      {full ? address : shortAddr(address)}
    </a>
  );
}

export function TxLink({ hash }: { hash: string }) {
  const d = useSite();
  return (
    <a href={txUrl(d.network, hash)} target="_blank" rel="noreferrer" className="mono">
      {shortAddr(hash)}
    </a>
  );
}

/** Lit cells for small counts (an epoch, up to 128), a bar beyond. */
export function Cells({ total, done, label }: { total: number; done: number; label: string }) {
  if (total > 128) {
    const pct = total ? Math.min(100, (done / total) * 100) : 0;
    return (
      <div className="bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <span style={{ width: `${pct}%` }} />
      </div>
    );
  }
  return (
    <div className="cells" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      {Array.from({ length: total }, (_, i) => <i key={i} className={i < done ? 'on' : i === done ? 'next' : ''} />)}
    </div>
  );
}

export function Notice({ kind = 'info', title, children, action }: { kind?: 'info' | 'error'; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={`notice${kind === 'error' ? ' error' : ''}`} role={kind === 'error' ? 'alert' : 'status'}>
      {title ? <strong>{title}</strong> : null}
      {children ? <div className="small" style={{ marginTop: title ? 4 : 0 }}>{children}</div> : null}
      {action ? <div className="row">{action}</div> : null}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children ? <div className="small">{children}</div> : null}
      {action ? <div className="row" style={{ marginTop: 16 }}>{action}</div> : null}
    </div>
  );
}

/**
 * `success` is the sentence for a transaction that did what was asked. When the receipt shows that rent was
 * credited instead of sent (the owner's address refused the ETH), `credited` replaces it; without that prop the
 * fact is appended.
 */
export function TxStatus({ state, success, credited }: { state: TxState; success?: ReactNode; credited?: ReactNode }) {
  if (state.phase === 'idle') return null;
  const live = (msg: ReactNode) => (
    <p className="status-line" role="status" aria-live="polite">
      {msg}
    </p>
  );
  switch (state.phase) {
    case 'checking':
      return live('Checking against the chain (eth_call simulation and gas estimate)…');
    case 'wallet':
      return (
        <div className="stack" style={{ gap: 8 }}>
          {live(<>Confirm in your wallet. Check that it shows the same transaction as below.{state.note ? <> {state.note}</> : null}</>)}
          {state.preview ? <TxPreviewBox p={state.preview} /> : null}
        </div>
      );
    case 'pending':
      return live(<>Sent: {state.hash ? <TxLink hash={state.hash} /> : null}. Waiting for the block…</>);
    case 'success':
      return live(
        <>
          {state.credited && credited ? credited : (success ?? 'Done.')}{' '}
          {state.credited ? <>{formatEth(state.credited)} could not be delivered to your address and was credited to it instead. Withdraw it under My NFTs. </> : null}
          {state.hash ? <TxLink hash={state.hash} /> : null}
        </>,
      );
    case 'error':
      return (
        <p className="status-line" role="alert">
          <b className="accent">{failureLabel(state)}</b> {state.error} {state.hash ? <TxLink hash={state.hash} /> : null}
        </p>
      );
  }
}

/** What the wallet is about to sign, shown on the page (no blind signing). */
export function TxPreviewBox({ p }: { p: TxPreview }) {
  return (
    <dl className="kv small tx-preview" aria-label="Transaction to sign">
      <dt>To</dt><dd className="mono break">{p.to} <span className="muted">({p.contract})</span></dd>
      <dt>Network</dt><dd>{p.network} (chain id {p.chainId})</dd>
      <dt>Call</dt><dd className="mono break">{p.call}</dd>
      <dt>Value</dt><dd>{p.value}</dd>
      <dt>Gas limit</dt><dd>{p.gas}</dd>
      <dt>Data</dt><dd className="mono break">{p.data.length > 140 ? <details><summary>{p.data.slice(0, 74)}… ({(p.data.length - 2) / 2} bytes)</summary>{p.data}</details> : p.data}</dd>
    </dl>
  );
}

// ---------------------------------------------------------------- dialog (native <dialog>: focus trap and Esc for free)
export function Dialog({ open, onClose, title, children, footer, labelledBy }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; labelledBy?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const id = labelledBy ?? `dlg-${title.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <dialog ref={ref} className="modal" aria-labelledby={id} onClose={onClose} onCancel={onClose}>
      <div className="modal-head">
        <h2 id={id} style={{ fontSize: 'var(--t-h3)' }}>{title}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M1 1l12 12M13 1L1 13" stroke="currentColor" strokeWidth="1.5" /></svg>
        </button>
      </div>
      <div className="modal-body">{children}</div>
      {footer ? <div className="modal-foot">{footer}</div> : null}
    </dialog>
  );
}
