// Types for the generated wrapper of art/terminal/generator.js (hand-written; the .js is generated).
export interface TerminalToken {
  tokenId: string | number | bigint;
  seed: string;
  revealed: boolean;
  fallbackSeed: boolean;
  level: number;
  epoch: number;
  mintedAt: string | number | bigint;
  mintBlock: string | number | bigint;
}
declare const PQTerminal: {
  render(token: TerminalToken, opts?: { showLevel?: boolean }): string;
  traits(seedHex: string, fallbackSeed?: boolean): Record<string, string>;
  metadata(token: TerminalToken): string;
  tokenURI(token: TerminalToken): string;
  base64(ascii: string): string;
};
export default PQTerminal;
