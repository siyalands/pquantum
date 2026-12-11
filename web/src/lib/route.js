// Hash-route parsing. Everything after "#" is attacker-controllable (a link can carry any hash), so parsing never
// throws, never produces a URL to navigate to, and only ever yields a path that is matched against a fixed set of
// routes. There are no redirects driven by URL parameters anywhere on the site.
const MAX = 200;
/** Path from a location hash: "#/nft/12" -> "/nft/12". Anything odd becomes "/" or a not-found path. */
export function pathFromHash(hash) {
    let h = hash.replace(/^#/, '');
    if (h.length > MAX)
        h = h.slice(0, MAX);
    h = h.split('?')[0].split('#')[0];
    if (!h.startsWith('/') || h.startsWith('//'))
        return '/';
    // keep printable ASCII only (display and matching never need more)
    return h.replace(/[^\x21-\x7e]/g, '');
}
export function safeDecode(s) {
    try {
        return decodeURIComponent(s);
    }
    catch {
        return null;
    }
}
/** Matches "/nft/:id" style patterns; null when it does not match or a segment does not decode. */
export function match(pattern, path) {
    const p = pattern.split('/').filter(Boolean);
    const s = path.split('?')[0].split('/').filter(Boolean);
    if (p.length !== s.length)
        return null;
    const out = {};
    for (let i = 0; i < p.length; i++) {
        if (p[i].startsWith(':')) {
            const v = safeDecode(s[i]);
            if (v === null)
                return null;
            out[p[i].slice(1)] = v;
        }
        else if (p[i] !== s[i])
            return null;
    }
    return out;
}
/** Token id from a route segment: 1 to 2^64 - 1, decimal digits only. */
export function parseTokenId(s) {
    if (!/^[1-9]\d{0,19}$/.test(s))
        return null;
    const v = BigInt(s);
    return v < 1n << 64n ? v : null;
}
