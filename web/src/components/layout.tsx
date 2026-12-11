import { useEffect, useState, type ReactNode } from 'react';
import { Link } from '../router';
import { allDeployments, useDeployment, useSetChain } from '../state/deployment';
import { useProtocol } from '../state/protocol';
import { customRpc, rpcUrls, setCustomRpc, addressUrl } from '../config/networks';
import { ConnectButton, WrongNetworkBanner } from './wallet';
import { Dialog, Mark } from './ui';
import { explainError } from '../lib/errors';
import { formatInt } from '../lib/format';

const NAV = [
  { to: '/mine', label: 'Mine' },
  { to: '/collection', label: 'Collection' },
  { to: '/token', label: 'Token' },
  { to: '/docs', label: 'Docs' },
];

export function Layout({ path, children }: { path: string; children: ReactNode }) {
  const d = useDeployment();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [path]);
  useEffect(() => {
    document.body.style.overflow = menu ? 'hidden' : '';
  }, [menu]);
  const active = (to: string) => path === to || path.startsWith(to + '/') || (to === '/collection' && path.startsWith('/nft/'));

  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>
        Skip to content
      </a>
      {d.network.testnet ? (
        <div className="testnet-strip" role="note">
          <div className="wrap">
            <b>TESTNET</b>
            <span>{d.network.name}. Test ETH only. The contracts are unaudited; the testnet versions include a sweep for the deployer.</span>
          </div>
        </div>
      ) : null}
      <header className="header">
        <div className="wrap">
          <Link to="/" className="brand plain" aria-label="PQuantum home">
            <Mark size={26} title="" />
            <span><b>PQ</b>uantum</span>
          </Link>
          <nav className={`nav${menu ? ' open' : ''}`} id="site-nav" aria-label="Main">
            {NAV.map((n) => (
              <Link key={n.to} to={n.to} aria-current={active(n.to) ? 'page' : undefined}>
                {n.label}
              </Link>
            ))}
          </nav>
          <span className="spacer" />
          <span className="net-badge" title={`Chain id ${d.chainId}`}>{d.network.name}{d.network.testnet ? ' · testnet' : ''}</span>
          <ConnectButton compact />
          <button className="icon-btn menu-btn" aria-expanded={menu} aria-controls="site-nav" aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu((m) => !m)}>
            <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
              {menu ? <path d="M2 1l14 12M16 1L2 13" stroke="currentColor" strokeWidth="1.5" /> : <path d="M0 1h18M0 7h18M0 13h18" stroke="currentColor" strokeWidth="1.5" />}
            </svg>
          </button>
        </div>
      </header>
      <WrongNetworkBanner />
      <RpcBanner />
      <main id="main" tabIndex={-1} style={{ outline: 'none' }}>
        {children}
      </main>
      <Footer />
    </>
  );
}

function RpcBanner() {
  const p = useProtocol();
  if (!p.error || p.data) return null;
  return (
    <div className="banner" role="alert">
      <div className="wrap">
        <span>Cannot read the chain right now. {explainError(p.error)}</span>
        <button className="btn small" onClick={() => p.refetch()}>Retry</button>
      </div>
    </div>
  );
}

function Footer() {
  const d = useDeployment();
  const setChain = useSetChain();
  const p = useProtocol();
  const [rpcOpen, setRpcOpen] = useState(false);
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="cols">
          <div>
            <div className="row" style={{ color: 'var(--paper)' }}>
              <Mark size={22} title="" />
              <span><b>PQ</b>uantum</span>
            </div>
            <p style={{ marginTop: 12 }}>
              Proof of work on Ethereum: break a small elliptic-curve lock in your browser, mint an NFT. The contracts are unaudited. Nothing on this site is
              financial advice.
            </p>
            <p className="small" style={{ marginTop: 12 }}>
              {p.data?.blockNumber != null ? <>Read from {d.network.name} at block {formatInt(p.data.blockNumber)}.</> : <>Reading {d.network.name}…</>}
            </p>
          </div>
          <div>
            <span className="label">Contracts</span>
            <ul>
              <li><a href={addressUrl(d.network, d.collection.address)} target="_blank" rel="noreferrer">Collection (NFT)</a></li>
              <li><a href={addressUrl(d.network, d.token.address)} target="_blank" rel="noreferrer">Token (PQ)</a></li>
              <li><a href={addressUrl(d.network, d.hook.address)} target="_blank" rel="noreferrer">Hook (pool)</a></li>
              <li><Link to="/docs">All addresses in the docs</Link></li>
            </ul>
          </div>
          <div>
            <span className="label">Site</span>
            <ul>
              <li><button className="linklike" onClick={() => setRpcOpen(true)}>RPC settings</button></li>
              {allDeployments.length > 1 ? (
                <li>
                  <label className="small">
                    Network{' '}
                    <select className="select" value={d.chainId} onChange={(e) => setChain(Number(e.target.value))} style={{ minHeight: 36, width: 'auto' }}>
                      {allDeployments.map((x) => <option key={x.chainId} value={x.chainId}>{x.network.name}</option>)}
                    </select>
                  </label>
                </li>
              ) : null}
              <li><a href="OFL-IBM-Plex-Mono.txt">Font licence (IBM Plex Mono, OFL)</a></li>
              <li><Link to="/docs">Risks</Link></li>
            </ul>
          </div>
        </div>
      </div>
      <RpcDialog open={rpcOpen} onClose={() => setRpcOpen(false)} />
    </footer>
  );
}

function RpcDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const d = useDeployment();
  const [value, setValue] = useState(() => customRpc(d.chainId));
  const [err, setErr] = useState('');
  const save = () => {
    const v = value.trim();
    if (v && !/^https?:\/\/\S+$/.test(v)) {
      setErr('Enter a full http(s) URL, or leave the field empty to use the defaults.');
      return;
    }
    setCustomRpc(d.chainId, v);
    location.reload();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="RPC settings"
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={save}>Save and reload</button>
        </>
      }
    >
      <div className="stack">
        <p className="small">
          The site reads everything from {d.network.name} through public RPC endpoints, tried in order. Your own endpoint goes first. It is stored in this
          browser only.
        </p>
        <div className="field">
          <label htmlFor="rpc">Your RPC URL ({d.network.name})</label>
          <input id="rpc" className="input mono" value={value} onChange={(e) => { setValue(e.target.value); setErr(''); }} placeholder="https://…" inputMode="url" autoComplete="off" spellCheck={false} />
          {err ? <span className="err">{err}</span> : <span className="hint">Leave empty to use the defaults.</span>}
        </div>
        <div>
          <span className="label">In use now</span>
          <ol className="small mono" style={{ margin: '8px 0 0', paddingLeft: 20 }}>
            {rpcUrls(d.chainId).map((u) => <li key={u} className="break">{u}</li>)}
          </ol>
        </div>
      </div>
    </Dialog>
  );
}
