// The outbound "Trade PQ" link of the Token page. This site has no swap form; the link is the whole trading surface.
// It comes from "tradeUrl" in site.config.json (per chain id), is checked when the site is built (vite.config.ts stops
// the build on a bad value) and once more here: https only, no credentials, and only a host on the allowlist of
// config/published.mjs. Without a value for the chain there is no link at all.
import { validTradeUrl } from './published.mjs';

export function tradeLink(chainId: number, urls: Record<string, string> = __TRADE_URLS__): { href: string; host: string } | null {
  const href = validTradeUrl(urls[String(chainId)]);
  return href ? { href, host: new URL(href).hostname } : null;
}
