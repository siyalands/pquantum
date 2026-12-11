import { jsx as _jsx } from "react/jsx-runtime";
// Route gate for the admin view. Tiny: it only reads the connected address. Unless it is the deployer of the
// current deployment, it renders the same not-found page as any unknown path; the admin page itself is another
// chunk, fetched only for the deployer.
import { lazy, Suspense } from 'react';
import { useConnection } from 'wagmi';
import { Web3 } from '../web3/Web3';
import { useDeployment } from '../state/deployment';
import { isAdminAddress } from '../lib/admin';
import { NotFound } from '../components/NotFound';
const Admin = lazy(() => import('./Admin'));
function Gate({ path }) {
    const d = useDeployment();
    const { address } = useConnection();
    if (!isAdminAddress(address, d.manifest.addresses.deployer))
        return _jsx(NotFound, { path: path });
    return (_jsx(Suspense, { fallback: _jsx("div", { className: "wrap section", "aria-busy": "true", children: _jsx("span", { className: "skeleton", style: { minWidth: "24ch" } }) }), children: _jsx(Admin, {}) }));
}
export function AdminGate({ path }) {
    return (_jsx(Web3, { children: _jsx(Gate, { path: path }) }));
}
