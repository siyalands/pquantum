import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_DEPLOYMENT, DEPLOYMENTS, deploymentFor, type Deployment } from '../config/deployments';

interface Ctx {
  deployment: Deployment;
  setChainId: (id: number) => void;
}
const DeploymentContext = createContext<Ctx | null>(null);
const KEY = 'pq.chain';

export function DeploymentProvider({ children }: { children: ReactNode }) {
  const [chainId, setChainId] = useState<number>(() => {
    const saved = Number(localStorage.getItem(KEY));
    return deploymentFor(saved) ? saved : (DEFAULT_DEPLOYMENT?.chainId ?? 0);
  });
  useEffect(() => localStorage.setItem(KEY, String(chainId)), [chainId]);
  const deployment = deploymentFor(chainId) ?? DEFAULT_DEPLOYMENT;
  const value = useMemo(() => (deployment ? { deployment, setChainId } : null), [deployment]);
  if (!value) {
    return (
      <main className="wrap section">
        <h1>No deployment</h1>
        <p>No deployment manifest was found. Run <code>npm run sync</code> in web/ and rebuild.</p>
      </main>
    );
  }
  return <DeploymentContext.Provider value={value}>{children}</DeploymentContext.Provider>;
}

export function useDeployment(): Deployment {
  const c = useContext(DeploymentContext);
  if (!c) throw new Error('useDeployment outside DeploymentProvider');
  return c.deployment;
}
export function useSetChain() {
  const c = useContext(DeploymentContext);
  if (!c) throw new Error('useSetChain outside DeploymentProvider');
  return c.setChainId;
}
export const allDeployments = DEPLOYMENTS;
