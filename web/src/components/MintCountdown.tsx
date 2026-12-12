// Before MINT_START: a countdown to the opening, on chain time (state/protocol.ts: newest block timestamp plus the
// local seconds since it was read; the visitor's clock setting does not move it). It is rendered from useLive(),
// which recomputes every second, so it disappears by itself when minting opens.
import { useLive } from '../state/protocol';
import { formatBits, formatClock, formatDuration, formatUtc } from '../lib/format';

export function MintCountdown({ mining = false }: { mining?: boolean }) {
  const { data, live } = useLive();
  if (!data || !live || live.started) return null;
  const decayMinutes = (data.launchBits - data.startBits) * 4;
  return (
    <div className="notice mint-countdown" role="status" aria-live="off">
      <span className="label">Minting opens in</span>
      <p className="figure" data-testid="mint-countdown" style={{ margin: '8px 0' }}>{formatClock(live.opensIn)}</p>
      <div className="small">
        At {formatUtc(data.mintStart, true)}, by the chain's own clock. No mint can be sent before that: the contract rejects it.
        {' '}The level starts at {formatBits(data.launchBits)} and falls by 1 bit every 4 minutes until the first mint
        {data.launchBits > data.startBits ? <>, reaching the floor of {formatBits(data.startBits)} after {formatDuration(decayMinutes * 60)} if nobody mints</> : null}.
        {mining
          ? <> You can mine now: a solved lock does not expire, and it can be minted from the moment the level has fallen to its size.</>
          : <> Locks can be mined before the opening and minted once the level has fallen to their size.</>}
      </div>
    </div>
  );
}
