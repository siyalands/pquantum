// Parses the on-chain tokenURI (a data: URI built by the renderer, SPEC 16). Accepts base64 and percent-encoded
// JSON; returns null rather than throwing on anything unexpected. The image is only ever used as an <img src>,
// so an SVG inside it cannot run script.

export interface TokenMetadata {
  name?: string;
  description?: string;
  image?: string;
  attributes: { trait_type: string; value: string | number; display_type?: string }[];
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function parseTokenUri(uri: string): TokenMetadata | null {
  try {
    let json: string;
    if (uri.startsWith('data:application/json;base64,')) json = decodeBase64Utf8(uri.slice('data:application/json;base64,'.length));
    else if (uri.startsWith('data:application/json;utf8,')) json = decodeURIComponent(uri.slice('data:application/json;utf8,'.length));
    else if (uri.startsWith('data:application/json,')) json = decodeURIComponent(uri.slice('data:application/json,'.length));
    else return null;
    const o = JSON.parse(json);
    if (!o || typeof o !== 'object') return null;
    const image = typeof o.image === 'string' && /^data:image\/(svg\+xml|png|gif|webp)[;,]/.test(o.image) ? o.image : undefined;
    const attributes = Array.isArray(o.attributes)
      ? o.attributes.filter((a: unknown) => a && typeof a === 'object' && 'trait_type' in (a as object)).map((a: { trait_type: unknown; value: unknown; display_type?: unknown }) => ({
          trait_type: String(a.trait_type),
          value: typeof a.value === 'number' ? a.value : String(a.value),
          display_type: typeof a.display_type === 'string' ? a.display_type : undefined,
        }))
      : [];
    return { name: typeof o.name === 'string' ? o.name : undefined, description: typeof o.description === 'string' ? o.description : undefined, image, attributes };
  } catch {
    return null;
  }
}
