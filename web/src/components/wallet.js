import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Link } from '../router';
import { ADMIN_PATH, isAdminAddress } from '../lib/admin';
import { useState } from 'react';
import { useConnect, useConnection, useConnectors, useDisconnect, useSwitchChain } from 'wagmi';
import { useDeployment } from '../state/deployment';
import { shortAddr } from '../lib/format';
import { explainError } from '../lib/errors';
import { Dialog } from './ui';
export function ConnectButton({ compact = false }) {
    const { address, isConnected, connector, chainId } = useConnection();
    const d = useDeployment();
    const [open, setOpen] = useState(false);
    const [menu, setMenu] = useState(false);
    const disconnect = useDisconnect();
    if (isConnected && address) {
        return (_jsxs(_Fragment, { children: [_jsx("button", { className: "btn ghost small", onClick: () => setMenu(true), "aria-haspopup": "dialog", children: _jsx("span", { className: "mono", children: shortAddr(address) }) }), _jsx(Dialog, { open: menu, onClose: () => setMenu(false), title: "Wallet", footer: _jsxs(_Fragment, { children: [isAdminAddress(address, d.manifest.addresses.deployer) ? (_jsx(Link, { to: ADMIN_PATH, className: "btn ghost plain", onClick: () => setMenu(false), children: "Admin" })) : null, _jsx("button", { className: "btn ghost", onClick: () => setMenu(false), children: "Close" }), _jsx("button", { className: "btn", onClick: () => { disconnect.mutate(); setMenu(false); }, children: "Disconnect" })] }), children: _jsxs("dl", { className: "kv", children: [_jsx("dt", { children: "Address" }), _jsx("dd", { className: "mono break", children: address }), _jsx("dt", { children: "Wallet" }), _jsx("dd", { children: connector?.name ?? 'Browser wallet' }), _jsx("dt", { children: "Network" }), _jsx("dd", { children: chainId === d.chainId ? d.network.name : `chain ${chainId ?? 'unknown'} (this site uses ${d.network.name})` })] }) })] }));
    }
    return (_jsxs(_Fragment, { children: [_jsx("button", { className: `btn${compact ? ' small' : ''}`, onClick: () => setOpen(true), "aria-haspopup": "dialog", children: "Connect wallet" }), _jsx(ConnectDialog, { open: open, onClose: () => setOpen(false) })] }));
}
export function ConnectDialog({ open, onClose }) {
    const connectors = useConnectors();
    const connect = useConnect();
    const d = useDeployment();
    // EIP-6963 wallets announce themselves; the generic "Injected" entry is kept only when nothing announced itself.
    const announced = connectors.filter((c) => c.type === 'injected' && c.id !== 'injected');
    const list = announced.length ? announced : connectors.filter((c) => c.id === 'injected' && typeof window !== 'undefined' && window.ethereum);
    return (_jsx(Dialog, { open: open, onClose: onClose, title: "Connect a wallet", children: _jsxs("div", { className: "stack", children: [list.length === 0 ? (_jsxs("p", { className: "small", children: ["No browser wallet was found. Install a wallet extension that supports Ethereum, add the ", d.network.name, " network to it, and reload this page. Reading the chain works without a wallet."] })) : (_jsxs(_Fragment, { children: [_jsx("p", { className: "small muted", children: "Browser wallets found on this device. PQuantum asks only for your address; every transaction is shown to you before it is sent." }), _jsx("div", { className: "stack", style: { marginTop: 12 }, children: list.map((c) => (_jsxs("button", { className: "btn ghost block", style: { justifyContent: 'flex-start' }, disabled: connect.isPending, onClick: () => connect.mutate({ connector: c, chainId: d.chainId }, { onSuccess: onClose }), children: [connect.isPending && connect.variables?.connector === c ? _jsx("span", { className: "dot", "aria-hidden": "true" }) : null, c.icon && /^data:image\/(svg\+xml|png|webp|gif|jpeg)[;,]/.test(c.icon) ? _jsx("img", { src: c.icon, alt: "", width: 20, height: 20 }) : null, c.name] }, c.uid))) })] })), connect.error ? _jsx("p", { className: "status-line", role: "alert", children: explainError(connect.error) }) : null] }) }));
}
/** Banner shown when the wallet is connected to another chain than the site's deployment. */
export function WrongNetworkBanner() {
    const { isConnected, chainId } = useConnection();
    const d = useDeployment();
    const sw = useSwitchChain();
    if (!isConnected || chainId === undefined || chainId === d.chainId)
        return null;
    return (_jsx("div", { className: "banner floating", role: "region", "aria-label": "Network", children: _jsxs("div", { className: "wrap", children: [_jsxs("span", { children: ["Your wallet is on chain ", chainId, ". This site shows PQuantum on ", _jsx("b", { children: d.network.name }), "; transactions need that network."] }), _jsx("button", { className: "btn small", onClick: () => sw.mutate({ chainId: d.chainId }), disabled: sw.isPending, children: sw.isPending ? 'Confirm in your wallet…' : `Switch to ${d.network.name}` }), sw.error ? _jsx("span", { className: "small", role: "alert", children: explainError(sw.error) }) : null] }) }));
}
