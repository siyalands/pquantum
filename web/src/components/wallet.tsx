import { Link } from '../router';
import { ADMIN_PATH, isAdminAddress } from '../lib/admin';
import { useState } from 'react';
import { useConnect, useConnection, useConnectors, useDisconnect, useSwitchChain } from 'wagmi';
import { useDeployment } from '../state/deployment';
import { shortAddr } from '../lib/format';
import { explainError } from '../lib/errors';
import { Dialog } from './ui';

export function ConnectButton({ compact = false }: { compact?: boolean }) {
  const { address, isConnected, connector, chainId } = useConnection();
  const d = useDeployment();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const disconnect = useDisconnect();

  if (isConnected && address) {
    return (
      <>
        <button className="btn ghost small" onClick={() => setMenu(true)} aria-haspopup="dialog">
          <span className="mono">{shortAddr(address)}</span>
        </button>
        <Dialog
          open={menu}
          onClose={() => setMenu(false)}
          title="Wallet"
          footer={
            <>
              {isAdminAddress(address, d.manifest.addresses.deployer) ? (
                <Link to={ADMIN_PATH} className="btn ghost plain" onClick={() => setMenu(false)}>Admin</Link>
              ) : null}
              <button className="btn ghost" onClick={() => setMenu(false)}>Close</button>
              <button className="btn" onClick={() => { disconnect.mutate(); setMenu(false); }}>Disconnect</button>
            </>
          }
        >
          <dl className="kv">
            <dt>Address</dt>
            <dd className="mono break">{address}</dd>
            <dt>Wallet</dt>
            <dd>{connector?.name ?? 'Browser wallet'}</dd>
            <dt>Network</dt>
            <dd>{chainId === d.chainId ? d.network.walletName : `chain ${chainId ?? 'unknown'} (this site uses ${d.network.walletName})`}</dd>
          </dl>
        </Dialog>
      </>
    );
  }
  return (
    <>
      <button className={`btn${compact ? ' small' : ''}`} onClick={() => setOpen(true)} aria-haspopup="dialog">Connect wallet</button>
      <ConnectDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function ConnectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const connectors = useConnectors();
  const connect = useConnect();
  const d = useDeployment();
  // EIP-6963 wallets announce themselves; the generic "Injected" entry is kept only when nothing announced itself.
  const announced = connectors.filter((c) => c.type === 'injected' && c.id !== 'injected');
  const list = announced.length ? announced : connectors.filter((c) => c.id === 'injected' && typeof window !== 'undefined' && (window as { ethereum?: unknown }).ethereum);
  return (
    <Dialog open={open} onClose={onClose} title="Connect a wallet">
      <div className="stack">
        {list.length === 0 ? (
          <p className="small">
            No browser wallet was found. Install a wallet extension that supports Ethereum{__TESTNETS__ && d.network.testnet ? `, add the ${d.network.name} network to it,` : ''} and reload this page.
            Reading the chain works without a wallet.
          </p>
        ) : (
          <>
            <p className="small muted">Browser wallets found on this device. PQuantum asks only for your address; every transaction is shown to you before it is sent.</p>
            <div className="stack" style={{ marginTop: 12 }}>
              {list.map((c) => (
                <button
                  key={c.uid}
                  className="btn ghost block"
                  style={{ justifyContent: 'flex-start' }}
                  disabled={connect.isPending}
                  onClick={() => connect.mutate({ connector: c, chainId: d.chainId }, { onSuccess: onClose })}
                >
                  {connect.isPending && connect.variables?.connector === c ? <span className="dot" aria-hidden="true" /> : null}
                  {c.icon && /^data:image\/(svg\+xml|png|webp|gif|jpeg)[;,]/.test(c.icon) ? <img src={c.icon} alt="" width={20} height={20} /> : null}
                  {c.name}
                </button>
              ))}
            </div>
          </>
        )}
        {connect.error ? <p className="status-line" role="alert">{explainError(connect.error)}</p> : null}
      </div>
    </Dialog>
  );
}

const OTHER_CHAINS: Record<number, string> = { 1: 'Ethereum mainnet', 10: 'OP Mainnet', 56: 'BNB Chain', 137: 'Polygon', 8453: 'Base', 42161: 'Arbitrum One' };
const otherChainName = (id: number) => OTHER_CHAINS[id] ?? `another network (chain id ${id})`;

/** Banner shown when the wallet is connected to another chain than the site's deployment. */
export function WrongNetworkBanner() {
  const { isConnected, chainId } = useConnection();
  const d = useDeployment();
  const sw = useSwitchChain();
  if (!isConnected || chainId === undefined || chainId === d.chainId) return null;
  return (
    <div className="banner floating" role="region" aria-label="Network">
      <div className="wrap">
        <span>
          Your wallet is on {otherChainName(chainId)}. PQuantum is on <b>{d.network.walletName}</b> (chain id {d.chainId}); transactions need that network.
        </span>
        <button className="btn small" onClick={() => sw.mutate({ chainId: d.chainId })} disabled={sw.isPending}>
          {sw.isPending ? 'Confirm in your wallet…' : `Switch to ${d.network.walletName}`}
        </button>
        {sw.error ? <span className="small" role="alert">{explainError(sw.error)}</span> : null}
      </div>
    </div>
  );
}
