import { useMemo, useState } from 'react';
import { useConnection } from 'wagmi';
import { Link } from '../router';
import { useProtocol } from '../state/protocol';
import { useDeployment } from '../state/deployment';
import { useOwnedIds, useTokenMoney, useTokens, type TokenInfo } from '../state/tokens';
import { useTx } from '../state/tx';
import { OnChainImage } from '../components/TokenArt';
import { Empty, Notice, TxStatus } from '../components/ui';
import { ConnectButton } from '../components/wallet';
import { explainError } from '../lib/errors';
import { formatBits, formatEth, formatInt, formatPQ } from '../lib/format';

const PAGE = 24;

export function Collection({ tab }: { tab: 'all' | 'mine' }) {
  const p = useProtocol();
  return (
    <div className="wrap">
      <div className="page-head">
        <span className="label">Collection</span>
        <h1 style={{ fontSize: 'var(--t-h2)', marginTop: 8 }}>Every lock broken so far</h1>
        <p>
          {p.data ? <>{formatInt(p.data.totalMinted)} minted, {formatInt(p.data.totalBurned)} burned. </> : null}
          Images come from the contract's tokenURI. A new NFT stays sealed until the block after its mint exists; then anyone can reveal it.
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

function AllTokens() {
  const p = useProtocol();
  const [page, setPage] = useState(0);
  const total = p.data?.totalMinted;
  const ids = useMemo(() => {
    if (total === undefined) return [];
    const out: bigint[] = [];
    const start = total - BigInt(page * PAGE);
    for (let id = start; id > 0n && id > start - BigInt(PAGE); id--) out.push(id);
    return out;
  }, [total, page]);
  const { tokens, error, isLoading, refetch } = useTokens(ids);
  const pages = total ? Math.ceil(Number(total) / PAGE) : 0;

  if (p.error && !p.data) return <Notice kind="error" title="Cannot read the collection.">{explainError(p.error)}</Notice>;
  if (total === 0n) return <Empty title="Nothing minted yet" action={<Link to="/mine" className="btn plain">Mine the first lock</Link>}>The first NFT appears here after its mint.</Empty>;
  return (
    <section aria-label="All NFTs, newest first">
      {error && !tokens ? (
        <Notice kind="error" title="Cannot load these NFTs." action={<button className="btn small" onClick={() => refetch()}>Retry</button>}>{explainError(error)}</Notice>
      ) : (
        <Grid tokens={tokens} loading={isLoading || total === undefined} count={ids.length || 8} />
      )}
      {pages > 1 ? (
        <nav className="row" aria-label="Pages" style={{ marginTop: 24 }}>
          <button className="btn ghost small" disabled={page === 0} onClick={() => setPage((x) => x - 1)}>Newer</button>
          <span className="small muted">Page {page + 1} of {pages}</span>
          <button className="btn ghost small" disabled={page + 1 >= pages} onClick={() => setPage((x) => x + 1)}>Older</button>
        </nav>
      ) : null}
    </section>
  );
}

function Grid({ tokens, loading, count }: { tokens?: TokenInfo[]; loading: boolean; count: number }) {
  if (loading || !tokens) {
    return (
      <div className="gallery" aria-busy="true">
        {Array.from({ length: Math.min(count, 12) }, (_, i) => (
          <div key={i} className="card"><div className="art"><span className="skeleton" style={{ width: '40%', height: 12 }} /></div><div className="meta"><span className="skeleton" /></div></div>
        ))}
      </div>
    );
  }
  return (
    <ul className="gallery" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
      {tokens.map((t) => (
        <li key={t.id.toString()}>
          <Link to={`/nft/${t.id}`} className="card plain" aria-label={`NFT ${t.id}, ${formatBits(t.level)}${t.burned ? ', burned' : t.revealed ? '' : ', sealed'}`}>
            <div className="art"><OnChainImage t={t} size="card" /></div>
            <div className="meta">
              <span>#{formatInt(t.id)}</span>
              <span className="muted">{t.burned ? 'burned' : t.revealed ? formatBits(t.level) : `${formatBits(t.level)} · sealed`}</span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function MyTokens() {
  const { address } = useConnection();
  const d = useDeployment();
  const p = useProtocol();
  const owned = useOwnedIds(address, p.data?.totalMinted);
  const ids = useMemo(() => [...(owned.data ?? [])].reverse(), [owned.data]);
  const { tokens, isLoading } = useTokens(ids);
  const money = useTokenMoney(ids);
  const claimTx = useTx();
  const revealTx = useTx();

  if (!address) return <Empty title="Connect a wallet to see your NFTs" action={<ConnectButton />}>Your NFTs are found by reading the owner of every minted id. Nothing is sent.</Empty>;
  if (owned.isLoading || (ids.length && isLoading)) return <Grid loading count={8} />;
  if (owned.error) return <Notice kind="error" title="Cannot read ownership." action={<button className="btn small" onClick={() => owned.refetch()}>Retry</button>}>{explainError(owned.error)}</Notice>;
  if (!ids.length) return <Empty title="No NFTs in this wallet" action={<Link to="/mine" className="btn plain">Mine one</Link>}>This address owns no PQuantum NFT on {d.network.name}.</Empty>;

  const claimIds = ids.filter((id) => (money.map.get(id.toString())?.claimable ?? 0n) > 0n);
  const totalClaim = claimIds.reduce((s, id) => s + (money.map.get(id.toString())?.claimable ?? 0n), 0n);
  const revealIds = (tokens ?? []).filter((t) => t.revealStatus === 1).map((t) => t.id);

  return (
    <section aria-label="My NFTs" className="stack-lg">
      <div className="panel">
        <div className="panel-head">
          <span className="label">{formatInt(ids.length)} NFT{ids.length === 1 ? '' : 's'}</span>
          <span className="small muted">Rent claimable now: {formatEth(totalClaim)}</span>
        </div>
        <div className="toolbar">
          <button
            className="btn"
            disabled={claimIds.length === 0 || claimTx.busy}
            onClick={async () => {
              const r = await claimTx.run(
                claimIds.length === 1
                  ? { chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: 'claim', args: [claimIds[0]] }
                  : { chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: 'claimMany', args: [claimIds] },
              );
              if (r.ok) money.refetch();
            }}
          >
            {claimIds.length > 1 ? `Claim rent of ${claimIds.length} NFTs` : 'Claim rent'}
          </button>
          <button
            className="btn ghost"
            disabled={revealIds.length === 0 || revealTx.busy}
            onClick={async () => {
              await revealTx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi, functionName: 'revealMany', args: [revealIds] });
            }}
          >
            Reveal {revealIds.length || ''} sealed
          </button>
        </div>
        <TxStatus state={claimTx.state} success="Rent sent to the owner." />
        <TxStatus state={revealTx.state} success="Revealed." />
        {claimIds.length === 0 ? <p className="small muted" style={{ marginTop: 12 }}>Rent starts once the epoch after an NFT's epoch begins; nothing is claimable yet.</p> : null}
      </div>
      <div className="table-wrap">
        <table className="table stackable">
          <thead>
            <tr><th scope="col">NFT</th><th scope="col">Level</th><th scope="col">Epoch</th><th scope="col">Rent</th><th scope="col">Burn gives</th><th scope="col"><span className="sr-only">Open</span></th></tr>
          </thead>
          <tbody>
            {(tokens ?? []).map((t) => {
              const mo = money.map.get(t.id.toString());
              return (
                <tr key={t.id.toString()}>
                  <td data-label="NFT">#{formatInt(t.id)} {t.revealed ? null : <span className="muted">· sealed</span>}</td>
                  <td data-label="Level">{formatBits(t.level)}</td>
                  <td data-label="Epoch">{t.epoch}</td>
                  <td data-label="Rent">{mo ? formatEth(mo.claimable) : '…'}</td>
                  <td data-label="Burn gives">{mo ? formatPQ(mo.burnReward) : '…'}</td>
                  <td className="actions"><Link to={`/nft/${t.id}`} className="btn ghost small plain">Open</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
