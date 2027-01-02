/**
 * The Catalog's filters as a shareable address (`/catalog?rarity=…`), so a
 * reload, the back button or a shared link keeps what the player picked.
 * Defaults are left out of the address to keep plain `/catalog` links clean.
 */

import { RARITY_SLUGS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { withoutAddress } from '@/lib/search-text';

export const CATALOG_SORTS = [
  // The best match for a search; without one, by rarity.
  'best',
  'rarity',
  'name-asc',
  'name-desc',
  'atk-desc',
  'atk-asc',
  'def-desc',
  'def-asc',
] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];

export interface CatalogUrlState {
  q: string;
  rarities: RarityTier[];
  sort: CatalogSort;
  wishlist: boolean;
  hideOwned: boolean;
}

export const DEFAULT_CATALOG_STATE: CatalogUrlState = {
  q: '',
  rarities: [],
  sort: 'best',
  wishlist: false,
  hideOwned: false,
};

type RawParams = Record<string, string | string[] | undefined>;

const TIER_BY_SLUG = new Map<string, RarityTier>(
  RARITY_TIERS.map((tier) => [RARITY_SLUGS[tier], tier]),
);

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? '';
}

/**
 * What another app shared with the installed WikiDecks (`share_target` in the manifest): the
 * article of a Wikipedia address, else the words that came with it.
 */
function sharedSearch(params: RawParams): string {
  const texts = [first(params.url), first(params.text), first(params.title)];
  const address = texts.join(' ').match(/https?:\/\/(?:[a-z-]+\.){0,2}wikipedia\.org\/\S+/i)?.[0];
  if (address) return withoutAddress(address);
  return (
    texts.map((text) => text.replace(/https?:\/\/\S+/gi, '').trim()).find((text) => text) ?? ''
  );
}

export function parseCatalogUrlState(params: RawParams): CatalogUrlState {
  const rarities = first(params.rarity)
    .split(',')
    .map((slug) => TIER_BY_SLUG.get(slug.trim().toLowerCase()))
    .filter((tier): tier is RarityTier => Boolean(tier));
  const sort = first(params.sort);
  return {
    q: (first(params.q) || sharedSearch(params)).slice(0, 200),
    // Ladder order, deduplicated, so equal filters give equal addresses.
    rarities: RARITY_TIERS.filter((tier) => rarities.includes(tier)),
    sort: (CATALOG_SORTS as readonly string[]).includes(sort)
      ? (sort as CatalogSort)
      : DEFAULT_CATALOG_STATE.sort,
    wishlist: first(params.wishlist) === '1',
    hideOwned: first(params.hideOwned) === '1',
  };
}

/** `?…` for the state, or '' when everything is at its default. */
export function catalogUrlSearch(state: CatalogUrlState): string {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set('q', state.q.trim());
  const tiers = RARITY_TIERS.filter((tier) => state.rarities.includes(tier));
  if (tiers.length) params.set('rarity', tiers.map((tier) => RARITY_SLUGS[tier]).join(','));
  if (state.sort !== DEFAULT_CATALOG_STATE.sort) params.set('sort', state.sort);
  if (state.wishlist) params.set('wishlist', '1');
  if (state.hideOwned) params.set('hideOwned', '1');
  const search = params.toString();
  return search ? `?${search}` : '';
}

/** A card in the Catalog, its details open. For players; `/card/<id>` is the page to share. */
export function catalogCardHref(card: { id: string; displayTitle: string }): string {
  return `/catalog?${new URLSearchParams({ q: card.displayTitle, card: card.id })}`;
}

/** The request behind one page of the full catalog. */
export function catalogIndexPath(
  { q, sort, rarities }: Pick<CatalogUrlState, 'q' | 'sort' | 'rarities'>,
  cursor: string | null = null,
): string {
  const params = new URLSearchParams({ q, sort, rarities: rarities.join(','), limit: '60' });
  if (cursor) params.set('cursor', cursor);
  return `/api/catalog/index?${params}`;
}

/** What the full catalog can sort by: it has no DEF order, and a search has no ATK order. */
export function catalogIndexSort(sort: CatalogSort, q: string) {
  if (!q.trim()) return sort === 'best' || sort.startsWith('def') ? 'rarity' : catalogSort(sort);
  return sort.startsWith('atk') ? 'best' : catalogSort(sort);
}

/** The picked sort as the full catalog keeps it. */
export function catalogSort(sort: CatalogSort): Exclude<CatalogSort, 'def-desc' | 'def-asc'> {
  return sort === 'def-desc' || sort === 'def-asc' ? 'best' : sort;
}
