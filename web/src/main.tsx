import { createRoot } from 'react-dom/client';
import { WagmiProvider } from 'wagmi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { wagmiConfig } from './config/wagmi';
import { DeploymentProvider } from './state/deployment';
import { ClockProvider } from './state/clock';
import { MinerProvider } from './state/miner';
import { App } from './App';
import './styles/global.css';

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 2 } } });

// No <StrictMode>: its double-mounted effects would start two miner clients on the same IndexedDB in development.
createRoot(document.getElementById('root')!).render(
  <WagmiProvider config={wagmiConfig}>
    <QueryClientProvider client={queryClient}>
      <DeploymentProvider>
        <ClockProvider>
          <MinerProvider>
            <App />
          </MinerProvider>
        </ClockProvider>
      </DeploymentProvider>
    </QueryClientProvider>
  </WagmiProvider>,
);
