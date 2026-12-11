// Lazy islands of the layout (header wallet button, floating banners, footer chain status, RPC status dialog).
import { useSyncExternalStore } from 'react';
import { withWeb3 } from './Web3';
import { poolFor } from './config';
import { ConnectButton, WrongNetworkBanner } from '../components/wallet';
import { Dialog } from '../components/ui';
import { useProtocol } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { explainError } from '../lib/errors';
import { formatInt } from '../lib/format';

export const HeaderWallet = withWeb3(function HeaderWallet() {
  return <ConnectButton compact />;
});

function RpcBanner() {
  const p = useProtocol();
  // Only when there is nothing to show at all; with earlier values on screen the status line says "updating".
  if (!p.error || p.data) return null;
  return (
    <div className="banner floating" role="alert">
      <div className="wrap">
        <span>Cannot read the chain right now. {explainError(p.error)} Retrying on its own.</span>
        <button className="btn small" onClick={() => p.refetch()}>Retry now</button>
      </div>
    </div>
  );
}

export const Banners = withWeb3(function Banners() {
  return (
    <>
      <WrongNetworkBanner />
      <RpcBanner />
    </>
  );
});

export const FooterStatus = withWeb3(function FooterStatus() {
  const d = useDeployment();
  const p = useProtocol();
  if (p.data?.blockNumber == null) return <>Reading {d.network.name}…</>;
  return (
    <>
      Read from {d.network.name} at block {formatInt(p.data.blockNumber)}
      {p.stale ? <span className="muted"> · updating (last read {p.ageSeconds}s ago)</span> : null}.
    </>
  );
});

function usePoolHealth(chainId: number) {
  const pool = poolFor(chainId);
  // re-render on every health change; the snapshot is a cheap string
  useSyncExternalStore(
    (f) => pool.subscribe(f),
    () => pool.endpoints.map((e) => `${e.url}${e.cooldownUntil}${e.dead}${Math.round(e.latency)}`).join('|'),
  );
  return pool;
}

export const RpcDialog = withWeb3(function RpcDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const d = useDeployment();
  const pool = usePoolHealth(d.chainId);
  const now = Date.now();
  return (
    <Dialog open={open} onClose={onClose} title="RPC status">
      <div className="stack">
        <p className="small">
          Everything on this site is read from {d.network.name} through public RPC endpoints run by different operators. The fastest healthy one answers;
          when one fails, rate-limits or lags, the next one takes over. Transactions do not use these: your wallet sends them through its own connection.
        </p>
        <ol className="small mono" style={{ margin: 0, paddingLeft: 20 }}>
          {pool.ranked().concat(pool.endpoints.filter((e) => !pool.ranked().includes(e))).map((e) => (
            <li key={e.url} className="break">
              {new URL(e.url).host} <span className="muted">({e.operator})</span>{' '}
              {e.dead ? 'wrong chain, not used' : e.cooldownUntil > now ? `resting ${Math.ceil((e.cooldownUntil - now) / 1000)} s${e.lastError ? ` (${e.lastError.slice(0, 60)})` : ''}` : e.requests ? `${Math.round(e.latency)} ms` : 'standby'}
            </li>
          ))}
        </ol>
      </div>
    </Dialog>
  );
});
