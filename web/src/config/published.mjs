// Rules shared by the build (vite.config.ts), the generators (scripts/sync.mjs, scripts/llms.mjs), the launch check
// (scripts/prelaunch.mjs) and the site itself. Plain JavaScript so Node runs it without a compile step; the types are
// in published.d.mts.
//
// 1. THE PUBLISHED SET. A deployment manifest for Ethereum mainnet (chain id 1) makes mainnet the only network the
//    published site knows: the production bundle, public/deployments/, public/abi/ and the agent guides (llms.txt)
//    then describe mainnet alone. Without a mainnet manifest every synced manifest is published (today: Sepolia).
//    `npm run dev` always shows every synced manifest, so a testnet stays reachable for development.
//
// 2. site.config.json (committed, read at build time):
//      siteMode   "soon" | "app"   what `npm run build` makes when VITE_SITE_MODE is not set
//      tradeUrl   { "<chainId>": "<https url>" }   outbound "Trade PQ" link on the Token page; "" = no link
//
// 3. A trade link must be https, without credentials, on one of TRADE_HOSTS. Anything else stops the build and is
//    ignored by the page.

export const MAINNET = 1;

/** @param {number[]} chainIds chain ids of the synced manifests */
export function publishedChainIds(chainIds) {
  return chainIds.includes(MAINNET) ? [MAINNET] : [...chainIds];
}

export const TRADE_HOSTS = ['app.uniswap.org', 'fomo.family'];

/** The normalised URL when `url` is an acceptable trade link, otherwise null. */
export function validTradeUrl(url) {
  if (typeof url !== 'string' || url.trim() === '' || /[\s\\\u0000-\u001f]/.test(url)) return null; // no spaces, backslashes, control characters
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!TRADE_HOSTS.includes(u.hostname)) return null;
  return u.href;
}

/**
 * Checks the parsed site.config.json and returns it in normal form; throws with a plain message on anything wrong.
 * @param {unknown} raw
 */
export function parseSiteConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('site.config.json must be an object');
  const known = ['siteMode', 'tradeUrl'];
  for (const k of Object.keys(raw)) if (!known.includes(k)) throw new Error(`site.config.json: unknown key "${k}"`);
  const siteMode = raw.siteMode;
  if (siteMode !== 'soon' && siteMode !== 'app') throw new Error(`site.config.json: siteMode must be "soon" or "app", not ${JSON.stringify(siteMode)}`);
  const tradeUrl = {};
  const t = raw.tradeUrl ?? {};
  if (typeof t !== 'object' || Array.isArray(t)) throw new Error('site.config.json: tradeUrl must be an object of chain id -> URL');
  for (const [id, url] of Object.entries(t)) {
    if (!/^[1-9]\d*$/.test(id)) throw new Error(`site.config.json: tradeUrl key "${id}" is not a chain id`);
    if (url === '' || url === null) continue; // no link for this chain
    const ok = validTradeUrl(url);
    if (!ok) throw new Error(`site.config.json: tradeUrl for chain ${id} must be an https URL on one of ${TRADE_HOSTS.join(', ')}`);
    tradeUrl[id] = ok;
  }
  return { siteMode, tradeUrl };
}
