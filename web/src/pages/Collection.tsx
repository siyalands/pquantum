import { marketLink } from '../config/market';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useConnection, useReadContract } from 'wagmi';
import type { Abi } from 'viem';
import { Link } from '../router';
import { Web3 } from '../web3/Web3';
import { useProtocol } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { recordQuery, useAllInside, useAllTiers, useRecord, useTokenMoney, useTokenUri, warmRecords, recordQueryKey, type TokenMoney, type TokenRecord } from '../state/tokens';
import { useOwnedIds, ownedKey } from '../state/owned';
import { useTx } from '../state/tx';
import { ArtImage, NoImage, useLocalImage } from '../components/TokenArt';
import { Empty, Notice, TxStatus } from '../components/ui';
import { ConnectButton } from '../components/wallet';
import { explainError } from '../lib/errors';
import { parseTokenUri } from '../lib/metadata';
import { findCreditApi, recipientProblem } from '../lib/creditApi';
import { formatBits, formatEth, formatEthBadge, formatInt, formatPQ } from '../lib/format';
import { filterIds, needsInside, needsTiers, NO_FILTER, sumInside, type GalleryFilter, type GallerySort } from '../lib/gallery';
import { epochOf } from '../lib/math';
import { TIER_NAMES } from '../lib/tier';

export function Collection({ tab }: { tab: 'all' | 'mine' }) {
  return (
    <Web3>
      <CollectionPage tab={tab} />
    </Web3>
  );
}

function CollectionPage({ tab }: { tab: 'all' | 'mine' }) {
  const p = useProtocol();
  const market = marketLink(useDeployment().chainId);
  return (
    <div className="wrap">
      <div className="page-head">
        <span className="label">Collection</span>
        <h1 style={{ fontSize: 'var(--t-h2)', marginTop: 8 }}>Every lock broken so far</h1>
        <p>
          {p.data ? <>{formatInt(p.data.totalMinted)} minted, {formatInt(p.data.totalBurned)} burned. </> : <span className="skeleton" style={{ minWidth: '22ch' }} />}
          Images are the contract's tokenURI. A new NFT stays sealed until the block after its mint exists; then anyone can reveal it.
          {market ? <> Buy and sell on <a href={market.href} target="_blank" rel="noopener noreferrer">{market.name}</a>.</> : null}
        </p>
      </div>
      <div className="seg" role="tablist" aria-label="Which NFTs" style={{ marginBottom: 24 }}>
        <Link to="/collection" role="tab" aria-selected={tab === 'all'} className="plain seg-link" data-on={tab === 'all'}>All</Link>
        <Link to="/collection/mine" role="tab" aria-selected={tab === 'mine'} className="plain seg-link" data-on={tab === 'mine'}>My NFTs</Link>
      </div>
      {tab === 'all' ? <AllTokens /> : <MyTokens />}
    </div>
  );
}

// ---------------------------------------------------------------- virtualised gallery
const GAP = 16;
const MIN_CARD = 200;
const MIN_CARD_MOBILE = 150;
const META_H = 44; // .card .meta height (global.css)

/** Layout of a grid that renders only the rows near the viewport; card size is fixed, so nothing reflows. */
function useGridLayout(count: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 2]);
  const top = useRef(0);
  const min = typeof window !== 'undefined' && window.innerWidth < 560 ? MIN_CARD_MOBILE : MIN_CARD;
  const cols = width ? Math.max(1, Math.floor((width + GAP) / (min + GAP))) : 4;
  const cardW = width ? (width - GAP * (cols - 1)) / cols : min;
  const rowH = Math.round(cardW) + META_H + 2 + GAP;
  const rows = Math.ceil(count / cols);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.clientWidth);
      top.current = el.getBoundingClientRect().top + window.scrollY;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const y = window.scrollY - top.current;
      const overscan = window.innerHeight * 0.75;
      const first = Math.max(0, Math.floor((y - overscan) / rowH));
      const last = Math.min(rows - 1, Math.ceil((y + window.innerHeight + overscan) / rowH));
      setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    addEventListener('scroll', on, { passive: true });
    addEventListener('resize', on);
    return () => {
      removeEventListener('scroll', on);
      removeEventListener('resize', on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [rowH, rows]);

  return { ref, cols, cardW, rowH, rows, range };
}

function Gallery({ count, idAt, label, inside }: { count: number; idAt: (i: number) => bigint; label: string; inside?: ReadonlyMap<string, bigint> }) {
  const d = useDeployment();
  const qc = useQueryClient();
  const g = useGridLayout(count);
  const items: { i: number; id: bigint; x: number; y: number }[] = [];
  for (let r = g.range[0]; r <= g.range[1]; r++)
    for (let c = 0; c < g.cols; c++) {
      const i = r * g.cols + c;
      if (i >= count) break;
      items.push({ i, id: idAt(i), x: c * (g.cardW + GAP), y: r * g.rowH });
    }
  const key = items.map((x) => x.id).join(',');
  useEffect(() => {
    // cached revealed records from IndexedDB first (instant), then the network for what stays on screen
    const t = setTimeout(() => void warmRecords(qc, d, items.map((x) => x.id)), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <div ref={g.ref} className="vgrid" role="list" aria-label={label} style={{ height: Math.max(0, g.rows * g.rowH - GAP) }}>
      {items.map((x) => (
        <div key={x.id.toString()} role="listitem" className="vcell" style={{ width: g.cardW, transform: `translate(${x.x}px, ${x.y}px)` }}>
          <Card id={x.id} inside={inside?.get(x.id.toString())} />
        </div>
      ))}
    </div>
  );
}

/** Fetching starts only after a card has stayed mounted a moment (fast scrolling past does not request anything). */
function useDwell(ms: number) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return on;
}

const Card = memo(function Card({ id, inside }: { id: bigint; inside?: bigint }) {
  const qc = useQueryClient();
  const d = useDeployment();
  const cached = qc.getQueryData<TokenRecord>(recordQueryKey(d, id));
  const dwell = useDwell(cached ? 400 : 150);
  const rec = useRecord(id, { enabled: dwell || !!cached });
  const t = rec.data;
  const uriDwell = useDwell(900);
  const uri = useTokenUri(id, uriDwell && !!t && !t.burned);
  const local = useLocalImage(t && !t.burned ? t : undefined);
  const chainImage = useMemo(() => (uri.data ? parseTokenUri(uri.data)?.image : undefined), [uri.data]);
  const src = chainImage ?? local;
  const status = !t ? '' : t.burned ? 'burned' : t.revealed ? formatBits(t.level) : `${formatBits(t.level)} · sealed`;
  return (
    <Link to={`/nft/${id}`} className="card plain" aria-label={`NFT ${id}${t ? `, ${status}` : ''}${inside ? `, ${formatEthBadge(inside)} inside` : ''}`}>
      {inside && !t?.burned ? <span className="inside" title="Unclaimed rent inside this NFT; it goes to whoever owns it">{formatEthBadge(inside)}</span> : null}
      <div className="art">{t?.burned ? <NoImage t={t} /> : src ? <ArtImage src={src} alt="" /> : <span className="skeleton" style={{ width: '40%', height: 12 }} />}</div>
      <div className="meta">
        <span>#{formatInt(id)}</span>
        <span className="muted">{t ? status : <span className="skeleton" />}</span>
      </div>
    </Link>
  );
});

function AllTokens() {
  const p = useProtocol();
  const total = p.data?.totalMinted;
  if (p.error && !p.data) return <Notice kind="error" title="Cannot read the collection." action={<button className="btn small" onClick={() => p.refetch()}>Retry</button>}>{explainError(p.error)}</Notice>;
  if (total === 0n) return <Empty title="Nothing minted yet" action={<Link to="/mine" className="btn plain">Mine the first lock</Link>}>The first NFT appears here after its mint.</Empty>;
  if (total === undefined) return <GallerySkeleton />;
  return <FilteredTokens total={total} />;
}

function FilteredTokens({ total }: { total: bigint }) {
  const [f, setF] = useState<GalleryFilter>(NO_FILTER);
  const inside = useAllInside(total);
  const epochs = epochOf(total);
  // The tiers are read only once somebody opens the tier list or picks a tier (one more batch of reads).
  const [wantTiers, setWantTiers] = useState(false);
  const tiers = useAllTiers(total, wantTiers || f.tier != null);
  const waiting = (needsInside(f) && !inside.data) || (needsTiers(f) && !tiers.data);
  const ids = useMemo(() => (waiting ? [] : filterIds(total, f, epochOf, inside.data, tiers.data)), [total, f, inside.data, tiers.data, waiting]);
  const sum = useMemo(() => sumInside(ids, inside.data), [ids, inside.data]);
  const filtered = f.query.trim() !== '' || f.epoch != null || f.tier != null || f.insideOnly || f.sort !== 'newest';
  return (
    <section aria-label="All NFTs">
      <form className="filters" role="search" aria-label="Find NFTs" onSubmit={(e) => e.preventDefault()}>
        <input
          className="input" type="search" inputMode="numeric" placeholder="NFT number" aria-label="NFT number" value={f.query}
          onChange={(e) => setF({ ...f, query: e.target.value })}
        />
        <select className="select" aria-label="Epoch" value={f.epoch ?? ''} onChange={(e) => setF({ ...f, epoch: e.target.value === '' ? null : Number(e.target.value) })}>
          <option value="">All epochs</option>
          {Array.from({ length: epochs + 1 }, (_, e) => <option key={e} value={e}>Epoch {e}</option>)}
        </select>
        <select
          className="select" aria-label="Tier" value={f.tier ?? ''} onFocus={() => setWantTiers(true)} onPointerDown={() => setWantTiers(true)}
          onChange={(e) => setF({ ...f, tier: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value="">All tiers</option>
          {TIER_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
        </select>
        <select className="select" aria-label="Order" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value as GallerySort })}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="inside">Most ETH inside</option>
        </select>
        <label className="check" style={{ alignItems: 'center' }}>
          <input type="checkbox" checked={f.insideOnly} onChange={(e) => setF({ ...f, insideOnly: e.target.checked })} />
          <span>With ETH inside</span>
        </label>
        {filtered ? <button type="button" className="btn ghost small" onClick={() => setF(NO_FILTER)}>Clear</button> : null}
      </form>
      <p className="small muted" style={{ marginBottom: 16 }} role="status">
        {waiting ? (tiers.error && needsTiers(f) ? 'The tiers could not be read. Try again in a moment.' : 'Reading…') : (
          <>
            {formatInt(ids.length)} NFT{ids.length === 1 ? '' : 's'}
            {inside.data ? <> · <span className="rent">{formatEthBadge(sum)}</span> unclaimed rent inside {ids.length === 1 ? 'it' : 'them'}</> : inside.error ? ' · the amounts could not be read' : ' · reading the amounts…'}
            . The amount in orange on an NFT is rent it has earned and nobody has claimed; it goes to whoever owns the NFT.
          </>
        )}
      </p>
      {waiting ? <GallerySkeleton /> : ids.length === 0 ? (
        <Empty title="No NFT matches" action={<button className="btn" onClick={() => setF(NO_FILTER)}>Clear the filters</button>}>
          {f.query.trim() !== '' ? `There is no NFT with that number in this selection; the newest is #${formatInt(total)}.` : 'Nothing fits these filters right now.'}
        </Empty>
      ) : (
        <Gallery count={ids.length} idAt={(i) => ids[i]} label="NFTs" inside={inside.data} />
      )}
    </section>
  );
}

function GallerySkeleton({ n = 8 }: { n?: number }) {
  return (
    <div className="gallery" aria-busy="true">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="card"><div className="art"><span className="skeleton" style={{ width: '40%', height: 12 }} /></div><div className="meta"><span className="skeleton" /></div></div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- my NFTs
const PAGE = 24;

function MyTokens() {
  const { address } = useConnection();
  const d = useDeployment();
  const qc = useQueryClient();
  const owned = useOwnedIds(address);
  const all = useMemo(() => [...(owned.data ?? [])].reverse(), [owned.data]);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(all.length / PAGE));
  const ids = useMemo(() => all.slice(page * PAGE, page * PAGE + PAGE), [all, page]);
  const money = useTokenMoney(ids);
  const claimTx = useTx();
  const revealTx = useTx();
  const recs = useQueries({ queries: ids.map((id) => recordQuery(d, id)) }).map((q) => q.data);

  if (!address) return <Empty title="Connect a wallet to see your NFTs" action={<ConnectButton />}>Your NFTs are found from the collection's Transfer events and checked with ownerOf. Nothing is sent.</Empty>;
  if (owned.isLoading) return <GallerySkeleton n={4} />;
  if (owned.error && !owned.data) return <Notice kind="error" title="Cannot read ownership." action={<button className="btn small" onClick={() => owned.refetch()}>Retry</button>}>{explainError(owned.error)}</Notice>;
  if (!all.length) return (
    <div className="stack-lg">
      <CreditLine />
      <Empty title="No NFTs in this wallet" action={<Link to="/mine" className="btn plain">Mine one</Link>}>This address owns no PQuantum NFT on {d.network.name}.</Empty>
    </div>
  );

  const claimIds = ids.filter((id) => (money.map.get(id.toString())?.claimable ?? 0n) > 0n);
  const totalClaim = claimIds.reduce((s, id) => s + (money.map.get(id.toString())?.claimable ?? 0n), 0n);
  const revealIds = recs.filter((t): t is TokenRecord => !!t && t.revealStatus === 1).map((t) => t.id);

  return (
    <section aria-label="My NFTs" className="stack-lg">
      <CreditLine />
      <div className="panel">
        <div className="panel-head">
          <span className="label">{formatInt(all.length)} NFT{all.length === 1 ? '' : 's'}{owned.isFetching ? ' · updating' : ''}</span>
          <span className="small muted">Rent claimable on this page: <span className={totalClaim > 0n ? 'rent' : undefined}>{formatEth(totalClaim)}</span></span>
        </div>
        <div className="toolbar">
          <button
            className="btn"
            disabled={claimIds.length === 0 || claimTx.busy}
            onClick={async () => {
              const r = await claimTx.run(
                claimIds.length === 1
                  ? { chainId: d.chainId, address: d.collection.address, abi: d.collection.abi as Abi, functionName: 'claim', args: [claimIds[0]] }
                  : { chainId: d.chainId, address: d.collection.address, abi: d.collection.abi as Abi, functionName: 'claimMany', args: [claimIds] },
              );
              if (r.ok) {
                // optimistic: the claimed rent is now zero; the next read confirms
                qc.setQueryData<Map<string, TokenMoney>>(money.key, (m) => {
                  if (!m) return m;
                  const n = new Map(m);
                  for (const id of claimIds) { const v = n.get(id.toString()); if (v) n.set(id.toString(), { ...v, claimable: 0n }); }
                  return n;
                });
                void money.refetch();
              }
            }}
          >
            {claimTx.busy ? 'Claiming…' : claimIds.length > 1 ? `Claim rent of ${claimIds.length} NFTs` : 'Claim rent'}
          </button>
          <button
            className="btn ghost"
            disabled={revealIds.length === 0 || revealTx.busy}
            onClick={async () => {
              const r = await revealTx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi as Abi, functionName: 'revealMany', args: [revealIds] });
              if (r.ok) for (const id of revealIds) void qc.invalidateQueries({ queryKey: recordQueryKey(d, id) });
            }}
          >
            {revealTx.busy ? 'Revealing…' : `Reveal ${revealIds.length || ''} sealed`}
          </button>
        </div>
        <TxStatus state={claimTx.state} success="Rent sent to the owner." credited="Rent credited, not sent." />
        <TxStatus state={revealTx.state} success="Revealed." />
        {claimIds.length === 0 ? <p className="small muted" style={{ marginTop: 12 }}>Rent starts once the epoch after an NFT's epoch begins; nothing is claimable on this page yet.</p> : null}
      </div>
      <div className="table-wrap">
        <table className="table stackable">
          <thead>
            <tr><th scope="col">NFT</th><th scope="col">Level</th><th scope="col">Epoch</th><th scope="col">Rent</th><th scope="col">Burn gives</th><th scope="col"><span className="sr-only">Open</span></th></tr>
          </thead>
          <tbody>
            {ids.map((id) => <OwnedRow key={id.toString()} id={id} mo={money.map.get(id.toString())} />)}
          </tbody>
        </table>
      </div>
      {pages > 1 ? (
        <nav className="row" aria-label="Pages">
          <button className="btn ghost small" disabled={page === 0} onClick={() => setPage((x) => x - 1)}>Newer</button>
          <span className="small muted">Page {page + 1} of {pages}</span>
          <button className="btn ghost small" disabled={page + 1 >= pages} onClick={() => setPage((x) => x + 1)}>Older</button>
        </nav>
      ) : null}
      <p className="small muted">Found from the collection's Transfer events (cached in this browser) and checked with ownerOf; cross-checked against balanceOf.</p>
    </section>
  );
}

function OwnedRow({ id, mo }: { id: bigint; mo?: TokenMoney }) {
  const r = useRecord(id);
  const t = r.data;
  return (
    <tr>
      <td data-label="NFT">#{formatInt(id)} {t && !t.revealed ? <span className="muted">· sealed</span> : null}</td>
      <td data-label="Level">{t ? formatBits(t.level) : '…'}</td>
      <td data-label="Epoch">{t ? t.epoch : '…'}</td>
      <td data-label="Rent">{mo ? <span className={mo.claimable > 0n ? 'rent' : undefined}>{formatEth(mo.claimable)}</span> : '…'}</td>
      <td data-label="Burn gives">{mo ? formatPQ(mo.burnReward) : '…'}</td>
      <td className="actions"><Link to={`/nft/${id}`} className="btn ghost small plain">Open</Link></td>
    </tr>
  );
}

/** "Withdraw credited ETH": shown when the collection has a pull-payment ledger (ABI-detected) and a balance. */
function CreditLine() {
  const d = useDeployment();
  const { address } = useConnection();
  const api = useMemo(() => findCreditApi(d.collection.abi), [d]);
  const credit = useReadContract({
    address: d.collection.address,
    abi: d.collection.abi as Abi,
    functionName: api?.view ?? 'balanceOf',
    args: address ? [address] : undefined,
    chainId: d.chainId,
    query: { enabled: !!api && !!address, refetchInterval: 60_000 },
  });
  const tx = useTx();
  const txTo = useTx();
  const qc = useQueryClient();
  const [to, setTo] = useState('');
  const amount = (credit.data as bigint | undefined) ?? 0n;
  // After a withdrawal the credit is zero; the line stays until the page is left so that its result can be read.
  const done = tx.state.phase === 'success' || txTo.state.phase === 'success';
  if (!api || !address || (amount === 0n && !done)) return null;
  if (amount === 0n) {
    return (
      <div className="panel">
        <div className="panel-head"><span className="label">Credited ETH</span><span className="small muted">nothing left to withdraw</span></div>
        <TxStatus state={tx.state} success="Withdrawn." />
        <TxStatus state={txTo.state} success="Withdrawn." />
      </div>
    );
  }
  const problem = to.trim() === '' ? null : recipientProblem(to, address, [d.collection.address, d.hook.address, d.token.address]);
  const canSendTo = to.trim() !== '' && problem === null;
  return (
    <div className="panel">
      <div className="panel-head"><span className="label">Credited ETH</span><span className="small muted">rent that could not be paid out directly</span></div>
      <div className="row">
        <span>{formatEth(amount)}</span>
        <button
          className="btn"
          disabled={tx.busy}
          onClick={async () => {
            const r = await tx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi as Abi, functionName: api.withdraw });
            if (r.ok) void credit.refetch();
            void qc.invalidateQueries({ queryKey: ownedKey(d, address) });
          }}
        >
          {tx.busy ? 'Withdrawing…' : 'Withdraw credited ETH'}
        </button>
      </div>
      <TxStatus state={tx.state} success="Withdrawn." />
      {api.withdrawTo ? (
        <div className="stack" style={{ gap: 8, marginTop: 12 }}>
          <label className="small muted" htmlFor="credit-to">
            ETH was credited because this account refused it. If it still cannot receive ETH, send the credit to an address that can:
          </label>
          <div className="row">
            <input id="credit-to" name="credit-to" type="text" inputMode="text" autoComplete="off" spellCheck={false} placeholder="0x…" value={to} onChange={(e) => setTo(e.target.value)} aria-invalid={problem !== null} aria-describedby={problem ? 'credit-to-problem' : undefined} style={{ flex: '1 1 26ch', minWidth: 0 }} />
            <button
              className="btn ghost"
              disabled={!canSendTo || txTo.busy || tx.busy}
              onClick={async () => {
                const r = await txTo.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi as Abi, functionName: api.withdrawTo!, args: [to.trim()] });
                if (r.ok) { setTo(''); void credit.refetch(); }
              }}
            >
              {txTo.busy ? 'Withdrawing…' : 'Withdraw to this address'}
            </button>
          </div>
          {problem ? <p className="small" id="credit-to-problem" role="alert">{problem}</p> : null}
          <TxStatus state={txTo.state} success="Withdrawn." />
        </div>
      ) : null}
    </div>
  );
}
