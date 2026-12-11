// The full deployment (with ABIs) for the chain code; follows the light site context.
import { deploymentFor, type Deployment } from '../config/deployments';
import { useSite } from './site';

export function useDeployment(): Deployment {
  const s = useSite();
  const d = deploymentFor(s.chainId);
  if (!d) throw new Error(`no deployment for chain ${s.chainId}`);
  return d;
}
