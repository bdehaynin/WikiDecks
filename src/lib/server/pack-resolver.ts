/**
 * lib/server/pack-resolver.ts
 * ---------------------------------------------------------------------------
 * On-demand top-ups for booster openings: when a rolled rarity has no
 * local stock, mint a Wikipedia card into that tier instead of downgrading.
 *
 * Rules that keep the economy honest:
 *
 * - Local stock always wins: minting only covers tiers with *zero* unused
 *   local cards, and a minted card whose natural rarity misses the target
 *   is discarded (never force-assigned - rarity stays readership-derived,
 *   so outcomes can never be forced all-Legendary).
 * - Bounded: at most `MAX_MINTS_PER_OPENING` slots mint per opening, each
 *   from at most `MAX_MINT_CANDIDATES` random titles. Exhaustion falls
 *   through to the existing walk-down draw unchanged.
 * - Outside money transactions: routes top up *before* opening the coin
 *   transaction (network I/O must never hold one open). Minted cards persist
 *   as ordinary upserted `Card` rows, and the purchase record keeps naming
 *   every granted card - the audit trail is unchanged, only longer.
 * - One row per title ever: repeats converge on the stored card through
 *   `getOrCreateWikiCard`, and duplicates inside one opening are skipped.
 *
 * Deliberately *not* marked `server-only`: like `server/crafting.ts` and
 * `server/wiki-card-resolver.ts`, this module is imported by unit tests
 * with mocked Wikipedia/resolver. It still only ever runs server-side.
 */

import { RARITY_SLUGS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import type { DisplayCard } from '@/lib/card-types';
import { fetchRandomTitles } from '@/lib/wikipedia';
import { getOrCreateWikiCard } from './wiki-card-resolver';

/** Random-title candidates examined per missing slot. */
export const MAX_MINT_CANDIDATES = 5;
/** Bound the extra discovery lookup on a normally stocked opening. */
export const MAX_PACK_DISCOVERY_CANDIDATES = 2;
/** Minted slots per opening (bounds upstream latency). */
export const MAX_MINTS_PER_OPENING = 3;

/**
 * Which requested tiers need minting: distinct tiers, ladder order, with
 * zero local stock. Tiers with stock - even a single card - draw locally.
 */
export function planPackTopUps(
  requested: readonly RarityTier[],
  stockByTier: Record<RarityTier, number>,
): RarityTier[] {
  const missing = new Set<RarityTier>();
  for (const tier of requested) {
    if ((stockByTier[tier] ?? 0) <= 0) missing.add(tier);
  }
  return RARITY_TIERS.filter((tier) => missing.has(tier));
}

/** Minted card in the shape pack grids and grant code consume. */
export function toPackDisplayCard(card: {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  /** Article lead; always present on freshly minted cards. */
  extract?: string;
  imageUrl: string | null;
  pageUrl: string;
  rarity: RarityTier;
  rarityLabel: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
  categories: string[];
  isSensitive: boolean;
}): DisplayCard {
  return {
    ...card,
    raritySlug: RARITY_SLUGS[card.rarity],
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

/**
 * Mint one card naturally landing in `tier`, or null when the bounded
 * lottery finds none. `usedWikiTitles` guards the opening against dealing
 * the same fresh article twice.
 */
export async function mintCardForTier(
  tier: RarityTier,
  usedWikiTitles: Set<string>,
): Promise<DisplayCard | null> {
  let titles: string[];
  try {
    titles = await fetchRandomTitles(MAX_MINT_CANDIDATES);
  } catch {
    return null;
  }

  for (const title of titles) {
    let result;
    try {
      result = await getOrCreateWikiCard(title);
    } catch {
      continue;
    }
    if (result.kind !== 'ok' || result.card.rarity !== tier) continue;
    if (usedWikiTitles.has(result.card.wikiTitle)) continue;
    usedWikiTitles.add(result.card.wikiTitle);
    // Audit trail needs no log line: the minted row persists as an ordinary
    // upserted Card (fresh `defAt`) and the purchase record names every
    // granted card id, minted or not.
    return toPackDisplayCard(result.card);
  }
  return null;
}

/**
 * Discover one fresh article for an opening, when its natural rarity matches
 * a rolled slot. The rarity is never changed to fit the pack; a miss simply
 * falls back to the indexed catalogue. This keeps the pack odds intact while
 * letting ordinary openings steadily add eligible English Wikipedia pages.
 */
export async function mintPackDiscoveryCard(
  requested: readonly RarityTier[],
  alreadyInPool: ReadonlySet<string>,
): Promise<DisplayCard | null> {
  if (requested.length === 0) return null;

  let titles: string[];
  try {
    titles = await fetchRandomTitles(MAX_PACK_DISCOVERY_CANDIDATES);
  } catch {
    return null;
  }

  for (const title of titles) {
    let result;
    try {
      result = await getOrCreateWikiCard(title);
    } catch {
      continue;
    }
    if (result.kind !== 'ok' || alreadyInPool.has(result.card.wikiTitle)) continue;
    if (!requested.includes(result.card.rarity)) continue;
    return toPackDisplayCard(result.card);
  }
  return null;
}

/**
 * Fill every stockless requested tier (up to the per-opening cap).
 * Failures are silent by contract: the caller deals from whatever the
 * pool holds afterwards, walking down exactly like before.
 */
export async function ensurePackStock(
  requested: readonly RarityTier[],
  stockByTier: Record<RarityTier, number>,
): Promise<{ minted: DisplayCard[] }> {
  const missing = planPackTopUps(requested, stockByTier).slice(0, MAX_MINTS_PER_OPENING);
  const minted: DisplayCard[] = [];
  const usedWikiTitles = new Set<string>();
  for (const tier of missing) {
    const card = await mintCardForTier(tier, usedWikiTitles);
    if (card) {
      minted.push(card);
      stockByTier = { ...stockByTier, [tier]: (stockByTier[tier] ?? 0) + 1 };
    }
  }
  return { minted };
}
