// Build-time constants set by vite.config.ts (`define`).

/** False only in a production build that has a mainnet manifest: testnet networks, ABIs and wording are compiled out. */
declare const __TESTNETS__: boolean;
/** Outbound "Trade PQ" link per chain id, from site.config.json, validated at build time. */
declare const __TRADE_URLS__: Record<string, string>;
