// Build-time site mode, read by vite.config.ts. Pure functions only, so they are unit-tested.
//
//   soon  the coming-soon page: one static HTML page, its CSS, fonts and a tiny animation script. No React, no
//         wallet, chain or miner code, no RPC.
//   app   the full site (router, wallet, miner, chain reads). The default for `vite` (npm run dev).
//
// A build takes the mode from, in this order: the VITE_SITE_MODE environment variable; "siteMode" in the committed
// site.config.json (the launch switch: the host builds from Git, so changing that one value and pushing switches
// the public site); "soon".

export type SiteMode = 'soon' | 'app';

export function resolveSiteMode(value: string | undefined, command: 'build' | 'serve', configured?: SiteMode): SiteMode {
  const v = (value ?? '').trim().toLowerCase();
  if (v === '') return command === 'serve' ? 'app' : (configured ?? 'soon');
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
export const APP_ONLY_PUBLIC = ['llms.txt', 'llms-full.txt', 'abi', 'deployments', 'og-app.png'];

/**
 * Social cards (scripts/og-image.mjs): public/og.png carries the word SOON, public/og-app.png does not. The full
 * site links og-app.png and also ships it under the old name, so no card of the launched site says SOON.
 */
export const OG = { soon: 'og.png', app: 'og-app.png' };

export const SOON_ROBOTS = `# PQuantum (https://pquantum.xyz)
User-agent: *
Allow: /
`;
