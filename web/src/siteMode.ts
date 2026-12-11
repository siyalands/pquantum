// Build-time site mode (VITE_SITE_MODE), read by vite.config.ts. Pure functions only, so they are unit-tested.
//
//   soon  the coming-soon page: one static HTML page, its CSS, fonts and a tiny animation script. No React, no
//         wallet, chain or miner code, no RPC. The default for `vite build` (so Vercel ships it with no settings).
//   app   the full site (router, wallet, miner, chain reads). The default for `vite` (npm run dev).

export type SiteMode = 'soon' | 'app';

export function resolveSiteMode(value: string | undefined, command: 'build' | 'serve'): SiteMode {
  const v = (value ?? '').trim().toLowerCase();
  if (v === '') return command === 'serve' ? 'app' : 'soon';
  if (v === 'soon' || v === 'app') return v;
  throw new Error(`VITE_SITE_MODE must be "soon" or "app", not "${value}"`);
}

/** The HTML page Vite builds from (relative to web/) and the module it loads. */
export const ENTRY: Record<SiteMode, { html: string; script: string }> = {
  app: { html: 'index.html', script: '/src/main.tsx' },
  soon: { html: 'src/soon/index.html', script: '/src/soon/main.ts' },
};

/**
 * Files from public/ that describe a deployment (agent guides, ABIs, manifests). Generated and drift-checked by
 * scripts/sync.mjs in both modes, but not shipped in soon mode.
 */
export const APP_ONLY_PUBLIC = ['llms.txt', 'llms-full.txt', 'abi', 'deployments'];

export const SOON_ROBOTS = `# PQuantum (https://pquantum.xyz)
User-agent: *
Allow: /
`;
