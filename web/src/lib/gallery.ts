// Search, filter and sort of the Collection page's "All" gallery. Pure: ids in, ids out.
// "Inside" is the rent an NFT has accrued and not yet paid out (claimable); it belongs to whoever owns the NFT.

export type GallerySort = 'newest' | 'oldest' | 'inside';

export interface GalleryFilter {
  /** Text of the number box; "" = no search. */
  query: string;
  /** Only NFTs of this epoch; null = every epoch. */
  epoch: number | null;
  /** Only NFTs of this tier (0..5); null = every tier. Sealed and burned NFTs have no tier. */
  tier: number | null;
  /** Only NFTs with unclaimed rent inside. */
  insideOnly: boolean;
  sort: GallerySort;
}

export const NO_FILTER: GalleryFilter = { query: '', epoch: null, tier: null, insideOnly: false, sort: 'newest' };

/** The NFT number typed into the search box ("12", "#12", " 12 "), or null when it is not a number. */
export function parseIdQuery(query: string): bigint | null {
  const s = query.trim().replace(/^#/, '').replace(/[\s,._]/g, '');
  if (!/^\d{1,15}$/.test(s)) return null;
  const n = BigInt(s);
  return n >= 1n ? n : null;
}

/** Whether the filter needs the per-NFT amounts before it can be applied. */
export const needsInside = (f: GalleryFilter) => f.insideOnly || f.sort === 'inside';
/** Whether the filter needs the per-NFT tiers before it can be applied. */
export const needsTiers = (f: GalleryFilter) => f.tier != null;

/**
 * The ids to show, in order. `inside` maps id -> unclaimed rent in wei (missing = 0); it is only read when the
 * filter needs it. A search for a number that does not exist gives an empty list.
 */
export function filterIds(total: bigint, f: GalleryFilter, epochOf: (id: bigint) => number, inside?: ReadonlyMap<string, bigint>, tiers?: ReadonlyMap<string, number>): bigint[] {
  const amount = (id: bigint) => inside?.get(id.toString()) ?? 0n;
  let ids: bigint[] = [];
  if (f.query.trim() !== '') {
    const id = parseIdQuery(f.query);
    if (id != null && id <= total) ids = [id];
  } else {
    for (let id = total; id >= 1n; id--) ids.push(id);
  }
  if (f.epoch != null) ids = ids.filter((id) => epochOf(id) === f.epoch);
  if (f.tier != null) ids = ids.filter((id) => tiers?.get(id.toString()) === f.tier);
  if (f.insideOnly) ids = ids.filter((id) => amount(id) > 0n);
  if (f.sort === 'oldest') ids.reverse();
  else if (f.sort === 'inside') {
    ids.sort((a, b) => {
      const x = amount(a), y = amount(b);
      return x === y ? (a > b ? -1 : 1) : x > y ? -1 : 1;
    });
  }
  return ids;
}

/** Sum of the unclaimed rent inside the given NFTs. */
export function sumInside(ids: bigint[], inside?: ReadonlyMap<string, bigint>): bigint {
  let s = 0n;
  if (inside) for (const id of ids) s += inside.get(id.toString()) ?? 0n;
  return s;
}
