import { marketLink, X_URL } from '../config/market';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Link } from '../router';
import { allSites, useSite, useSetChain } from '../state/site';
import { addressUrl } from '../config/networks';
import { Mark } from './ui';

// Parts that need the chain code are lazy islands with same-size placeholders, so the shell paints first and
// nothing moves when they arrive. Banners float over the page (fixed), so they never push content down.
const HeaderWallet = lazy(() => import('../web3/islands').then((m) => ({ default: m.HeaderWallet })));
const Banners = lazy(() => import('../web3/islands').then((m) => ({ default: m.Banners })));
const FooterStatus = lazy(() => import('../web3/islands').then((m) => ({ default: m.FooterStatus })));
const RpcDialog = lazy(() => import('../web3/islands').then((m) => ({ default: m.RpcDialog })));

const NAV = [
  { to: '/mine', label: 'Mine' },
  { to: '/collection', label: 'Collection' },
  { to: '/token', label: 'Token' },
  { to: '/docs', label: 'Docs' },
];

export function Layout({ path, children }: { path: string; children: ReactNode }) {
  const d = useSite();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [path]);
  useEffect(() => {
    document.body.style.overflow = menu ? 'hidden' : '';
  }, [menu]);
  const headerMarket = marketLink(d.chainId);
  const active = (to: string) => path === to || path.startsWith(to + '/') || (to === '/collection' && path.startsWith('/nft/'));

  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>
        Skip to content
      </a>
      {__TESTNETS__ && d.network.testnet ? (
        <div className="net-strip" role="note">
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
            {headerMarket ? <a href={headerMarket.href} target="_blank" rel="noopener noreferrer">{headerMarket.name}<span aria-hidden="true">&nbsp;↗</span></a> : null}
            <a href={X_URL} target="_blank" rel="noopener noreferrer" aria-label="PQuantum on X">X<span aria-hidden="true">&nbsp;↗</span></a>
          </nav>
          <span className="spacer" />
          <span className="net-badge" title={`Chain id ${d.chainId}`}>{d.network.name}{__TESTNETS__ && d.network.testnet ? ' · testnet' : ''}</span>
          <span className="wallet-slot">
            <Suspense fallback={<button className="btn small" disabled>Connect wallet</button>}>
              <HeaderWallet />
            </Suspense>
          </span>
          <button className="icon-btn menu-btn" aria-expanded={menu} aria-controls="site-nav" aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu((m) => !m)}>
            <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
              {menu ? <path d="M2 1l14 12M16 1L2 13" stroke="currentColor" strokeWidth="1.5" /> : <path d="M0 1h18M0 7h18M0 13h18" stroke="currentColor" strokeWidth="1.5" />}
            </svg>
          </button>
        </div>
      </header>
      <Suspense fallback={null}>
        <Banners />
      </Suspense>
      <main id="main" tabIndex={-1} style={{ outline: 'none' }}>
        {children}
      </main>
      <Footer />
    </>
  );
}

function Footer() {
  const d = useSite();
  const setChain = useSetChain();
  const [rpcOpen, setRpcOpen] = useState(false);
  const market = marketLink(d.chainId);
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
              Proof of work on Ethereum: break a small elliptic-curve lock in your browser, mint an NFT.{' '}
              {__TESTNETS__ && d.manifest.testnetVariants
                ? 'The contracts are unaudited.'
                : 'The contracts have no owner and no admin keys; they have had two internal security reviews and no audit by an external firm.'}{' '}
              Nothing on this site is financial advice.
            </p>
            <p className="small footer-status" style={{ marginTop: 12 }}>
              <Suspense fallback={<>Reading {d.network.name}…</>}>
                <FooterStatus />
              </Suspense>
            </p>
          </div>
          <div>
            <span className="label">Contracts</span>
            <ul>
              <li><a href={addressUrl(d.network, d.addresses.collection)} target="_blank" rel="noopener noreferrer">Collection (NFT)</a></li>
              <li><a href={addressUrl(d.network, d.addresses.token)} target="_blank" rel="noopener noreferrer">Token (PQ)</a></li>
              <li><a href={addressUrl(d.network, d.addresses.hook)} target="_blank" rel="noopener noreferrer">Hook (pool)</a></li>
              <li><Link to="/docs">All addresses in the docs</Link></li>
            </ul>
          </div>
          <div>
            <span className="label">Site</span>
            <ul>
              {market ? <li><a href={market.href} target="_blank" rel="noopener noreferrer">Collection on {market.name}</a></li> : null}
              <li><a href={X_URL} target="_blank" rel="noopener noreferrer">PQuantum on X</a></li>
              <li><button className="linklike" onClick={() => setRpcOpen(true)}>RPC status</button></li>
              {allSites.length > 1 ? (
                <li>
                  <label className="small">
                    Network{' '}
                    <select className="select" value={d.chainId} onChange={(e) => setChain(Number(e.target.value))} style={{ minHeight: 36, width: 'auto' }}>
                      {allSites.map((x) => <option key={x.chainId} value={x.chainId}>{x.network.name}</option>)}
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
      {rpcOpen ? (
        <Suspense fallback={null}>
          <RpcDialog open onClose={() => setRpcOpen(false)} />
        </Suspense>
      ) : null}
    </footer>
  );
}
