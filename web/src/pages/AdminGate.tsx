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

function Gate({ path }: { path: string }) {
  const d = useDeployment();
  const { address } = useConnection();
  if (!isAdminAddress(address, d.manifest.addresses.deployer)) return <NotFound path={path} />;
  return (
    <Suspense fallback={<div className="wrap section" aria-busy="true"><span className="skeleton" style={{ minWidth: "24ch" }} /></div>}>
      <Admin />
    </Suspense>
  );
}

export function AdminGate({ path }: { path: string }) {
  return (
    <Web3>
      <Gate path={path} />
    </Web3>
  );
}
