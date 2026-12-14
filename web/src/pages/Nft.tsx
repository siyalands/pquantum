import { useMemo, useState } from 'react';
import { useConnection } from 'wagmi';
import { useQueryClient } from '@tanstack/react-query';
import type { Abi } from 'viem';
import { Web3 } from '../web3/Web3';
import { Link } from '../router';
import { useDeployment } from '../state/deployment';
import { useProtocol } from '../state/protocol';
import { useNow } from '../state/clock';
import { recordQueryKey, useRecord, useTokenMoney, useTokenUri, type TokenMoney } from '../state/tokens';
import { useTx } from '../state/tx';
import { ArtImage, NoImage, localTokenUri, useLocalImage, terminalTraits } from '../components/TokenArt';
import { parseTokenUri } from '../lib/metadata';
import { parseTokenId } from '../lib/route';
import { AddressLink, Dialog, Empty, Notice, TxStatus } from '../components/ui';
import { ConnectButton } from '../components/wallet';
import { blockUrl } from '../config/networks';
import { formatBits, formatClock, formatEth, formatInt, formatPQ, formatUtc } from '../lib/format';
import { explainError } from '../lib/errors';
import { BURN_DELAY, createdBefore } from '../lib/math';

export function Nft({ idParam }: { idParam: string }) {
  return (
    <Web3>
      <NftPage idParam={idParam} />
    </Web3>
  );
}

function NftPage({ idParam }: { idParam: string }) {
  const parsed = parseTokenId(idParam);
  const valid = parsed !== null;
  const id = parsed ?? 0n;
  const p = useProtocol();
  const d = useDeployment();
  const qc = useQueryClient();
  const { address } = useConnection();
  const now = useNow();
  const rec = useRecord(valid ? id : null, { live: true });
  const uri = useTokenUri(valid ? id : null, !!rec.data && !rec.data.burned);
  const money = useTokenMoney(valid ? [id] : []);
  const isLoading = rec.isLoading;
  const error = rec.error;
  const refetch = () => { void rec.refetch(); void uri.refetch(); };
  const meta = useMemo(() => (uri.data ? parseTokenUri(uri.data) : null), [uri.data]);
  const matches = useMemo(() => (uri.data && rec.data ? uri.data === localTokenUri(rec.data) : null), [uri.data, rec.data]);
  const claimTx = useTx();
  const revealTx = useTx();
  const burnTx = useTx();
  const [confirmBurn, setConfirmBurn] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [view, setView] = useState<'chain' | 'terminal'>('chain');
  const local = useLocalImage(rec.data && !rec.data.burned ? rec.data : undefined);

  const back = <Link to="/collection" className="small">← Collection</Link>;
  if (!valid) return <div className="wrap section"><Empty title="Not an NFT id" action={back}>Token ids are whole numbers from 1.</Empty></div>;
  if (p.data && id > p.data.totalMinted) return <div className="wrap section"><Empty title={`NFT ${formatInt(id)} does not exist yet`} action={back}>{formatInt(p.data.totalMinted)} have been minted so far.</Empty></div>;
  if (error && !rec.data) return <div className="wrap section"><Notice kind="error" title="Cannot read this NFT." action={<button className="btn small" onClick={() => refetch()}>Retry</button>}>{explainError(error)}</Notice></div>;
  const t = rec.data;
  const mo = money.map.get(id.toString());
  const isOwner = !!t?.owner && !!address && t.owner.toLowerCase() === address.toLowerCase();
  const traits = t ? terminalTraits(t) : null;
  const ready = t && mo;
  const burnWait = mo && mo.readyAt > now ? mo.readyAt - now : 0;

  const reveal = async () => {
    const r = await revealTx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi as Abi, functionName: 'reveal', args: [id] });
    if (r.ok) { void qc.invalidateQueries({ queryKey: recordQueryKey(d, id) }); void qc.invalidateQueries({ queryKey: ['tokenURI', d.chainId, d.collection.address, id.toString()] }); }
  };
  const claim = async () => {
    const r = await claimTx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi as Abi, functionName: 'claim', args: [id] });
    if (r.ok) {
      qc.setQueryData<Map<string, TokenMoney>>(money.key, (m) => (m && m.get(id.toString()) ? new Map(m).set(id.toString(), { ...m.get(id.toString())!, claimable: 0n }) : m));
      void money.refetch();
    }
  };
  const burn = async () => {
    const r = await burnTx.run({ chainId: d.chainId, address: d.collection.address, abi: d.collection.abi as Abi, functionName: 'burn', args: [id] });
    if (r.ok) {
      setConfirmBurn(false);
      if (t) qc.setQueryData(recordQueryKey(d, id), { ...t, owner: undefined, exists: false, burned: true });
      void qc.invalidateQueries({ queryKey: recordQueryKey(d, id) });
      void money.refetch();
    }
  };

  return (
    <div className="wrap">
      <div className="page-head">
        {back}
        <h1 style={{ fontSize: 'var(--t-h2)', marginTop: 12 }}>NFT #{formatInt(id)}</h1>
        {t ? <p>{t.burned ? 'Burned. Its mint record stays readable.' : t.revealed ? (t.fallbackSeed ? 'Revealed with the fallback seed.' : 'Revealed.') : 'Sealed: the seed is not fixed yet.'}</p> : null}
      </div>
      <div className="split">
        <div className="stack">
          <div className="seg" role="group" aria-label="Image">
            <button aria-pressed={view === 'chain'} onClick={() => setView('chain')}>On-chain image</button>
            <button aria-pressed={view === 'terminal'} onClick={() => setView('terminal')} disabled={!t}>Reference render</button>
          </div>
          <div className="art-frame">
            {t?.burned ? <NoImage t={t} /> : view === 'chain' ? (meta?.image ? <ArtImage src={meta.image} alt={`${meta.name ?? `NFT ${id}`}, image from tokenURI`} eager /> : local ? <ArtImage src={local} alt={`NFT ${id}`} eager /> : <span className="skeleton" style={{ width: '30%' }} />) : local ? <ArtImage src={local} alt={`Reference render of NFT ${id}`} eager /> : <span className="skeleton" style={{ width: '30%' }} />}
          </div>
          <p className="small muted">
            {view === 'chain'
              ? meta
                ? <>Image and metadata returned by the contract (tokenURI). {matches === true ? 'Byte-identical to the reference renderer run in this browser.' : matches === false ? 'It differs from the reference renderer run in this browser.' : null}</>
                : 'Reading tokenURI from the contract; shown meanwhile: the reference renderer’s image for this record.'
              : 'Rendered in this browser by the Terminal reference renderer (art/terminal) from the on-chain record.'}
          </p>
        </div>
        <div className="stack-lg">
          {isLoading || !t ? (
            <div className="panel"><span className="skeleton" style={{ width: '60%' }} /></div>
          ) : (
            <>
              <section className="panel" aria-labelledby="rec-h">
                <h2 id="rec-h" className="label" style={{ fontSize: 'var(--t-label)', fontWeight: 400 }}>Record</h2>
                <dl className="kv" style={{ marginTop: 12 }}>
                  <dt>Owner</dt>
                  <dd>{t.owner ? <AddressLink address={t.owner} /> : 'none (burned)'}{isOwner ? <span className="muted"> · you</span> : null}</dd>
                  <dt>Level</dt><dd>{formatBits(t.level)}</dd>
                  <dt>Epoch</dt><dd>{t.epoch} <span className="muted">(NFTs {formatInt(createdBefore(t.epoch) + 1n)}–{formatInt(createdBefore(t.epoch + 1))})</span></dd>
                  <dt>Minted</dt><dd>{formatUtc(t.mintedAt)}</dd>
                  <dt>Mint block</dt><dd><a href={blockUrl(d.network, t.mintBlock)} target="_blank" rel="noreferrer">{formatInt(t.mintBlock)}</a></dd>
                  <dt>Seed</dt>
                  <dd className={t.revealed ? 'mono break' : undefined}>{t.revealed && t.seed ? t.seed : t.revealStatus === 1 ? `not fixed yet; block ${formatInt(t.mintBlock + 1n)} exists, so it can be revealed now` : `not fixed yet; waits for block ${formatInt(t.mintBlock + 1n)}`}</dd>
                </dl>
                {!t.revealed && !t.burned ? (
                  <div className="stack" style={{ marginTop: 16 }}>
                    {t.revealStatus === 1 ? (
                      <div className="row">
                        {address ? <button className="btn ghost" onClick={reveal} disabled={revealTx.busy}>Reveal</button> : <ConnectButton compact />}
                        <span className="small muted">Anyone may reveal; the next mints also reveal older NFTs on their own.</span>
                      </div>
                    ) : (
                      <p className="small muted">Revealable from block {formatInt(t.mintBlock + 2n)}.</p>
                    )}
                    <TxStatus state={revealTx.state} success="Revealed." />
                  </div>
                ) : null}
              </section>

              {traits || (meta?.attributes?.length ?? 0) > 0 ? (
                <section className="panel" aria-labelledby="tr-h">
                  <h2 id="tr-h" className="label" style={{ fontSize: 'var(--t-label)', fontWeight: 400 }}>Attributes</h2>
                  <dl className="kv" style={{ marginTop: 12 }}>
                    {meta?.attributes.map((a) => (
                      <FragmentKV key={`c-${a.trait_type}`} k={a.trait_type} v={String(a.value)} />
                    ))}
                  </dl>
                  {traits ? (
                    <>
                      <p className="small muted" style={{ marginTop: 16 }}>Terminal design traits (from the seed, computed in this browser):</p>
                      <dl className="kv" style={{ marginTop: 8 }}>
                        {Object.entries(traits).map(([k, v]) => <FragmentKV key={`t-${k}`} k={k} v={v} />)}
                      </dl>
                    </>
                  ) : null}
                </section>
              ) : null}

              {!t.burned ? (
                <section className="panel" aria-labelledby="money-h">
                  <h2 id="money-h" className="label" style={{ fontSize: 'var(--t-label)', fontWeight: 400 }}>Rent and burn</h2>
                  {!ready ? (
                    <p className="small muted" style={{ marginTop: 12 }}>Reading…</p>
                  ) : (
                    <>
                      <dl className="kv" style={{ marginTop: 12 }}>
                        <dt>Claimable rent</dt><dd className={mo.claimable > 0n ? 'rent' : undefined}>{formatEth(mo.claimable)}</dd>
                        <dt>Burn mints</dt><dd>{formatPQ(mo.burnReward)}</dd>
                        <dt>Burn allowed</dt>
                        <dd>
                          {mo.canBurn
                            ? 'yes'
                            : !mo.hasNext
                              ? 'no: a later NFT must be minted first'
                              : burnWait > 0
                                ? `in ${formatClock(burnWait)} (${BURN_DELAY / 60} min after the mint)`
                                : 'no'}
                        </dd>
                      </dl>
                      {isOwner ? (
                        <div className="stack" style={{ marginTop: 16 }}>
                          <div className="row">
                            <button className="btn" onClick={claim} disabled={claimTx.busy || mo.claimable === 0n}>Claim {formatEth(mo.claimable)}</button>
                            <button className="btn danger" onClick={() => { setUnderstood(false); burnTx.reset(); setConfirmBurn(true); }} disabled={!mo.canBurn}>Burn…</button>
                          </div>
                          <TxStatus state={claimTx.state} success="Rent sent." credited="Rent credited, not sent." />
                          {burnTx.state.phase === 'success' ? <TxStatus state={burnTx.state} success="Burned." /> : null}
                        </div>
                      ) : !address ? (
                        <div className="row" style={{ marginTop: 16 }}><ConnectButton compact /><span className="small muted">The owner can claim and burn.</span></div>
                      ) : null}
                    </>
                  )}
                </section>
              ) : null}
            </>
          )}
        </div>
      </div>

      <Dialog
        open={confirmBurn}
        onClose={() => !burnTx.busy && setConfirmBurn(false)}
        title={`Burn NFT #${formatInt(id)}?`}
        footer={
          <>
            <button className="btn ghost" onClick={() => setConfirmBurn(false)} disabled={burnTx.busy}>Keep it</button>
            <button className="btn danger" onClick={burn} disabled={!understood || burnTx.busy}>Burn NFT #{formatInt(id)}</button>
          </>
        }
      >
        <div className="stack">
          <p>Burning destroys this NFT. It cannot be undone.</p>
          {mo ? (
            <dl className="kv">
              <dt>You receive</dt><dd>{formatPQ(mo.burnReward)}, minted by the token contract</dd>
              <dt>Rent paid out</dt><dd>{formatEth(mo.claimable)}</dd>
              <dt>Stops</dt><dd>all future rent for this NFT</dd>
            </dl>
          ) : null}
          <p className="small muted">The PQ amount shrinks as later epochs fill (values read now; the exact amount is fixed by the block that includes the burn).</p>
          <label className="check">
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>I understand that NFT #{formatInt(id)} is destroyed for good.</span>
          </label>
          <TxStatus state={burnTx.state} success="Burned." />
        </div>
      </Dialog>
    </div>
  );
}

function FragmentKV({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  );
}
