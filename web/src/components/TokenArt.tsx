import { useMemo } from 'react';
import PQTerminal from '../generated/pq-terminal.js';
import type { TokenInfo } from '../state/tokens';

/** The image the contract returns (tokenURI). Only rendered as <img>, never inlined. */
export function OnChainImage({ t, size }: { t: TokenInfo; size?: 'card' | 'large' }) {
  if (t.meta?.image) {
    return <img src={t.meta.image} alt={`${t.meta.name ?? `NFT ${t.id}`}, image from tokenURI`} loading={size === 'card' ? 'lazy' : 'eager'} decoding="async" />;
  }
  return (
    <div className="small muted" style={{ padding: 16, textAlign: 'center' }}>
      {t.burned ? `NFT ${t.id} was burned` : 'No image'}
    </div>
  );
}

const toB64 = (s: string) => btoa(unescape(encodeURIComponent(s)));

/**
 * Client-side render with the Terminal reference renderer (art/terminal/generator.js) from the token's on-chain
 * record. A design preview, not the on-chain image of this deployment.
 */
export function TerminalPreview({ t }: { t: TokenInfo }) {
  const src = useMemo(() => {
    const svg = PQTerminal.render({
      tokenId: t.id,
      seed: t.revealed && t.seed ? t.seed : '0x' + '0'.repeat(64),
      revealed: t.revealed,
      fallbackSeed: t.fallbackSeed,
      level: t.level,
      epoch: t.epoch,
      mintedAt: t.mintedAt,
      mintBlock: t.mintBlock,
    });
    return 'data:image/svg+xml;base64,' + toB64(svg);
  }, [t.id, t.seed, t.revealed, t.fallbackSeed, t.level, t.epoch, t.mintedAt, t.mintBlock]);
  return <img src={src} alt={`Terminal design preview of NFT ${t.id}`} />;
}

export function terminalTraits(t: TokenInfo): Record<string, string> | null {
  if (!t.revealed || !t.seed) return null;
  return PQTerminal.traits(t.seed);
}
