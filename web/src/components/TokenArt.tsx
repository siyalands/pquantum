// Token images. The contract's tokenURI is byte-identical to the reference renderer's output (art/terminal,
// SPEC 16), so a card can show the image computed in this browser from the token's record while (or instead of)
// fetching the large tokenURI call. Every image is shown through <img src="data:…">: an SVG inside an <img> cannot run
// script or load anything, and nothing from the chain is ever inserted as markup.

import { useEffect, useState } from 'react';
import PQTerminal from '../generated/pq-terminal.js';
import type { TokenRecord } from '../state/tokens';
import type { TokenMetadata } from '../lib/metadata';

const ZERO_SEED = '0x' + '0'.repeat(64);

function terminalToken(t: TokenRecord) {
  return {
    tokenId: t.id,
    seed: t.seed ?? ZERO_SEED,
    revealed: t.revealed,
    fallbackSeed: t.fallbackSeed,
    level: t.level,
    epoch: t.epoch,
    mintedAt: t.mintedAt,
    mintBlock: t.mintBlock,
  };
}
const recKey = (t: TokenRecord) => `${t.id}:${t.revealed ? t.seed : 's'}:${t.fallbackSeed}:${t.level}:${t.mintedAt}:${t.mintBlock}`;

/** The tokenURI the reference renderer produces for this record (what the contract returns for it). */
export function localTokenUri(t: TokenRecord): string {
  return PQTerminal.tokenURI(terminalToken(t));
}

// Rendered images by record (bounded), so scrolling back does not recompute.
const cache = new Map<string, string>();
function remember(k: string, v: string) {
  cache.set(k, v);
  if (cache.size > 600) cache.delete(cache.keys().next().value!);
}
export function localImage(t: TokenRecord): string {
  const k = recKey(t);
  let v = cache.get(k);
  if (!v) {
    v = 'data:image/svg+xml;base64,' + PQTerminal.base64(PQTerminal.render(terminalToken(t)));
    remember(k, v);
  }
  return v;
}

// Idle-time render queue: cards ask for their image; renders run when the main thread is free, a few ms at a time,
// so scrolling a long gallery never stalls on string building.
type Job = { t: TokenRecord; done: (src: string) => void };
let queue: Job[] = [];
let scheduled = false;
const ric: (f: (d: { timeRemaining(): number }) => void) => void =
  typeof requestIdleCallback === 'function' ? (f) => requestIdleCallback(f, { timeout: 300 }) : (f) => setTimeout(() => f({ timeRemaining: () => 8 }), 16);
function pump() {
  scheduled = false;
  ric((dl) => {
    while (queue.length && dl.timeRemaining() > 2) {
      const j = queue.shift()!;
      j.done(localImage(j.t));
    }
    if (queue.length && !scheduled) {
      scheduled = true;
      pump();
    }
  });
}

/** The locally rendered image for a record, computed in idle time; null until ready. */
export function useLocalImage(t: TokenRecord | undefined): string | null {
  const [src, setSrc] = useState<string | null>(() => (t ? cache.get(recKey(t)) ?? null : null));
  const k = t ? recKey(t) : '';
  useEffect(() => {
    if (!t) return;
    const hit = cache.get(k);
    if (hit) return setSrc(hit);
    let live = true;
    const job: Job = { t, done: (s) => live && setSrc(s) };
    queue.push(job);
    if (!scheduled) {
      scheduled = true;
      pump();
    }
    return () => {
      live = false;
      queue = queue.filter((x) => x !== job);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);
  return src;
}

/** An image from metadata (on-chain or local); only data:image URIs reach here (lib/metadata.ts). */
export function ArtImage({ src, alt, eager }: { src: string; alt: string; eager?: boolean }) {
  return <img src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" width={1000} height={1000} />;
}

export function NoImage({ t }: { t?: TokenRecord }) {
  return (
    <div className="small muted" style={{ padding: 16, textAlign: 'center' }}>
      {t?.burned ? `NFT ${t.id} was burned` : 'No image'}
    </div>
  );
}

export function terminalTraits(t: TokenRecord): Record<string, string> | null {
  if (!t.revealed || !t.seed) return null;
  return PQTerminal.traits(t.seed, t.fallbackSeed);
}

export type { TokenMetadata };
