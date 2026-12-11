import { describe, expect, it } from 'vitest';
import { parseTokenUri } from './metadata';
// tokenURI(1) as returned by the Sepolia placeholder renderer on 2026-12-11 (shortened image).
const json = '{"name":"PQuantum placeholder #1","description":"Testnet placeholder. Not the final art.","image":"data:image/svg+xml;base64,PHN2Zy8+","attributes":[{"trait_type":"Level","value":54},{"trait_type":"Epoch","value":0},{"trait_type":"Revealed","value":"no"}]}';
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
describe('parseTokenUri', () => {
    it('reads base64 JSON', () => {
        const m = parseTokenUri('data:application/json;base64,' + b64(json));
        expect(m?.name).toBe('PQuantum placeholder #1');
        expect(m?.image).toBe('data:image/svg+xml;base64,PHN2Zy8+');
        expect(m?.attributes).toEqual([
            { trait_type: 'Level', value: 54, display_type: undefined },
            { trait_type: 'Epoch', value: 0, display_type: undefined },
            { trait_type: 'Revealed', value: 'no', display_type: undefined },
        ]);
    });
    it('reads utf8 JSON and handles non-ASCII', () => {
        const m = parseTokenUri('data:application/json;utf8,' + encodeURIComponent('{"name":"k·G = P","attributes":[]}'));
        expect(m?.name).toBe('k·G = P');
        const n = parseTokenUri('data:application/json;base64,' + b64('{"name":"y² = x³ − 3x + b"}'));
        expect(n?.name).toBe('y² = x³ − 3x + b');
    });
    it('drops images that are not data: images', () => {
        expect(parseTokenUri('data:application/json;utf8,' + encodeURIComponent('{"image":"https://x.test/a.png"}'))?.image).toBeUndefined();
        expect(parseTokenUri('data:application/json;utf8,' + encodeURIComponent('{"image":"javascript:alert(1)"}'))?.image).toBeUndefined();
    });
    it('returns null on garbage', () => {
        expect(parseTokenUri('ipfs://x')).toBeNull();
        expect(parseTokenUri('data:application/json;base64,@@@')).toBeNull();
        expect(parseTokenUri('data:application/json;utf8,{oops')).toBeNull();
    });
});
