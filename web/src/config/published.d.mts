export const MAINNET: 1;
export function publishedChainIds(chainIds: number[]): number[];
export const TRADE_HOSTS: string[];
export function validTradeUrl(url: unknown): string | null;
export interface SiteConfig {
  siteMode: 'soon' | 'app';
  tradeUrl: Record<string, string>;
}
export function parseSiteConfig(raw: unknown): SiteConfig;
