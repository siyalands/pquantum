import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAINNET, TRADE_HOSTS, parseSiteConfig, publishedChainIds, validTradeUrl } from './published.mjs';
import { tradeLink } from './trade';
import { pickDefault } from './manifests';
import { NETWORKS } from './networks';
import { OG, APP_ONLY_PUBLIC, resolveSiteMode } from '../siteMode';

describe('published set', () => {
  it('a mainnet manifest makes mainnet the only published network', () => {
    expect(publishedChainIds([11155111])).toEqual([11155111]);
    expect(publishedChainIds([1, 11155111])).toEqual([MAINNET]);
    expect(publishedChainIds([11155111, 1])).toEqual([1]);
    expect(publishedChainIds([])).toEqual([]);
  });
  it('the default network is the first site (mainnet sorts first) unless the env names an existing one', () => {
    const sites = [{ chainId: 1 }, { chainId: 11155111 }];
    expect(pickDefault(sites, undefined)?.chainId).toBe(1);
    expect(pickDefault(sites, '')?.chainId).toBe(1);
    expect(pickDefault(sites, '11155111')?.chainId).toBe(11155111);
    expect(pickDefault(sites, '5')?.chainId).toBe(1);
    expect(pickDefault(sites, 'abc')?.chainId).toBe(1);
    expect(pickDefault([{ chainId: 11155111 }], '1')?.chainId).toBe(11155111);
    expect(pickDefault([], '1')).toBeUndefined();
  });
  it('network metadata: Ethereum for chain id 1, with etherscan.io and ETH', () => {
    const n = NETWORKS[1];
    expect(n).toMatchObject({ chainId: 1, name: 'Ethereum', walletName: 'Ethereum mainnet', testnet: false });
    expect(n.explorer).toBe('https://etherscan.io');
    expect(n.nativeCurrency).toEqual({ name: 'Ether', symbol: 'ETH', decimals: 18 });
    // development and tests keep the testnet (the production build with a mainnet manifest drops it)
    expect(NETWORKS[11155111]).toMatchObject({ testnet: true, walletName: 'Sepolia testnet' });
  });
});

describe('trade link', () => {
  it('accepts only https URLs on the allowlisted hosts', () => {
    expect(TRADE_HOSTS).toEqual(['app.uniswap.org', 'fomo.family']);
    expect(validTradeUrl('https://app.uniswap.org/swap?chain=mainnet&outputCurrency=0x4dFF602Dc75b6aAcf88b3e181563E12537b2676b')).toMatch(/^https:\/\/app\.uniswap\.org\/swap\?/);
    expect(validTradeUrl('https://fomo.family/tokens/x')).toBe('https://fomo.family/tokens/x');
    for (const bad of [
      '', ' ', undefined, null, 5, {}, 'app.uniswap.org/swap', 'http://app.uniswap.org/swap', 'https://uniswap.org/', 'https://www.fomo.family/', 'https://app.uniswap.org.evil.example/',
      'https://evil.example/?https://app.uniswap.org', 'https://user:pw@app.uniswap.org/', 'https://user@fomo.family/', 'https://app.uniswap.org:8443/', 'javascript:alert(1)', 'data:text/html,x',
      '//app.uniswap.org/swap', ' https://fomo.family/', 'https://fomo.family/ ', 'https://app.uniswap.org\\@evil.example/', 'https://APP.UNISWAP.ORG@evil.example/',
    ]) expect(validTradeUrl(bad as string), String(bad)).toBeNull();
    expect(validTradeUrl('https://APP.UNISWAP.ORG/swap')).toBe('https://app.uniswap.org/swap');
  });
  it('tradeLink: nothing without a value for the chain, nothing for a bad value', () => {
    expect(tradeLink(1, {})).toBeNull();
    expect(tradeLink(1, { '1': '' })).toBeNull();
    expect(tradeLink(1, { '11155111': 'https://app.uniswap.org/swap' })).toBeNull();
    expect(tradeLink(1, { '1': 'https://evil.example/' })).toBeNull();
    expect(tradeLink(1, { '1': 'https://app.uniswap.org/swap' })).toEqual({ href: 'https://app.uniswap.org/swap', host: 'app.uniswap.org' });
    expect(tradeLink(1)).toBeNull(); // the committed site.config.json has no link
  });
});

describe('site.config.json', () => {
  const committed = JSON.parse(readFileSync(join(process.cwd(), 'site.config.json'), 'utf8'));
  it('the committed file is valid, says "soon" and has no trade link', () => {
    expect(parseSiteConfig(committed)).toEqual({ siteMode: 'soon', tradeUrl: {} });
  });
  it('normal form and refusals', () => {
    expect(parseSiteConfig({ siteMode: 'app' })).toEqual({ siteMode: 'app', tradeUrl: {} });
    expect(parseSiteConfig({ siteMode: 'app', tradeUrl: { '1': 'https://fomo.family/t', '11155111': '' } })).toEqual({ siteMode: 'app', tradeUrl: { '1': 'https://fomo.family/t' } });
    for (const bad of [null, [], 'app', {}, { siteMode: 'live' }, { siteMode: 'App' }, { siteMode: 'app', extra: 1 }, { siteMode: 'app', tradeUrl: [] }, { siteMode: 'app', tradeUrl: { mainnet: 'https://fomo.family/' } },
      { siteMode: 'app', tradeUrl: { '1': 'http://fomo.family/' } }, { siteMode: 'app', tradeUrl: { '1': 'https://evil.example/' } }, { siteMode: 'app', tradeUrl: { '1': 7 } }]) {
      expect(() => parseSiteConfig(bad), JSON.stringify(bad)).toThrow();
    }
  });
  it('precedence: VITE_SITE_MODE, then site.config.json (builds only), then "soon"', () => {
    expect(resolveSiteMode(undefined, 'build', 'app')).toBe('app');
    expect(resolveSiteMode('', 'build', 'app')).toBe('app');
    expect(resolveSiteMode('soon', 'build', 'app')).toBe('soon');
    expect(resolveSiteMode('app', 'build', 'soon')).toBe('app');
    expect(resolveSiteMode(undefined, 'build', 'soon')).toBe('soon');
    expect(resolveSiteMode(undefined, 'build')).toBe('soon');
    expect(resolveSiteMode(undefined, 'serve', 'soon')).toBe('app');
    expect(() => resolveSiteMode('live', 'build', 'app')).toThrow();
  });
  it('the social cards: og.png for the coming-soon page, og-app.png (kept out of that build) for the site', () => {
    expect(OG).toEqual({ soon: 'og.png', app: 'og-app.png' });
    expect(APP_ONLY_PUBLIC).toContain('og-app.png');
    const index = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
    expect(index).toContain('content="https://pquantum.xyz/og-app.png"');
    expect(index).not.toMatch(/soon/i);
  });
});
