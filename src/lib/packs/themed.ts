/**
 * lib/packs/themed.ts
 * ---------------------------------------------------------------------------
 * Collection-themed booster packs.
 *
 * Each theme targets one Wikipedia category (`category`): every card a
 * themed pack deals carries that category in its metadata, so collectors
 * chase sets instead of the global pool. Themes cost more than a random
 * booster of the same size — targeting is the premium.
 *
 * Matching is exact on the trimmed category name (case-insensitive).
 * Substring matching would leak near-miss categories into the pool
 * ("Quantum" matching "Quantum mysticism"); exactness keeps the promise
 * "every card belongs to this collection" auditable.
 */

import { rarityRank, type RarityTier } from '../scoring';

export interface ThemedPack {
  /** Stable slug used in `POST /api/packs/open-themed` and PackPurchase rows. */
  slug: string;
  name: string;
  blurb: string;
  /** Exact Wikipedia category every dealt card must carry. */
  category: string;
  /** Coin price for 5 targeted cards. */
  cost: number;
  /** Cards dealt per pack. */
  cardCount: number;
}

/** Cards dealt per themed pack. */
export const THEMED_PACK_CARD_COUNT = 5;

/**
 * Premium over a random 5-card booster: the Frontier Pack (750 coins) is
 * the closest random equivalent, and targeting roughly doubles its value.
 */
export const THEMED_PACK_COST = 1_200;

function theme(slug: string, name: string, category: string, blurb: string): ThemedPack {
  return { slug, name, category, cost: THEMED_PACK_COST, cardCount: THEMED_PACK_CARD_COUNT, blurb };
}

export const THEMED_PACKS: readonly ThemedPack[] = [
  theme(
    'ancient-greece',
    'Ancient Greece',
    'Ancient Greece',
    'Philosophers, city-states and myths from the classical world.',
  ),
  theme(
    'cheeses-of-the-world',
    'Cheeses of the World',
    'Cheeses',
    'Aged, blue, stretched and stinking — the dairy aisle as a set.',
  ),
  theme(
    'quantum-physics',
    'Quantum Physics',
    'Quantum mechanics',
    'Superposition, entanglement and the scientists who tamed them.',
  ),
  theme(
    'space-exploration',
    'Space Exploration',
    'Space exploration',
    'Missions, probes and the people who rode fire into orbit.',
  ),
] as const;

export const THEMED_PACKS_BY_SLUG: ReadonlyMap<string, ThemedPack> = new Map(
  THEMED_PACKS.map((pack) => [pack.slug, pack]),
);

export function getThemedPack(slug: string): ThemedPack | null {
  return THEMED_PACKS_BY_SLUG.get(slug) ?? null;
}

/** Normalised category key: trimmed, case-folded. */
export function normaliseCategory(category: string): string {
  return category.trim().toLowerCase();
}

/** True when the card belongs to the theme's collection. */
export function matchesTheme(
  categories: readonly string[],
  themePack: Pick<ThemedPack, 'category'>,
): boolean {
  const wanted = normaliseCategory(themePack.category);
  return categories.some((entry) => normaliseCategory(entry) === wanted);
}

/** Keep only pool cards carrying the theme's category. */
export function filterThemePool<T extends { categories: readonly string[] }>(
  pool: readonly T[],
  themePack: Pick<ThemedPack, 'category'>,
): T[] {
  return pool.filter((card) => matchesTheme(card.categories, themePack));
}

/**
 * Deal `count` distinct pool cards in ascending rarity order.
 *
 * Uniform within the theme (no rarity weights — the theme *is* the loot
 * table), drawn without replacement while the pool lasts, then recycling
 * rather than failing: small collections still open full packs. Returns
 * card indexes into the pool, so callers keep their own card type.
 */
export function dealThemeIndexes(
  poolSize: number,
  count: number,
  getTier: (index: number) => RarityTier,
  random: () => number,
): number[] {
  const take = Math.max(0, Math.floor(count));
  if (poolSize <= 0 || take === 0) return [];
  const indexes: number[] = [];
  const used = new Set<number>();
  while (indexes.length < take) {
    const spare = poolSize - used.size;
    let next: number;
    if (spare > 0) {
      const open = Array.from({ length: poolSize }, (_, i) => i).filter((i) => !used.has(i));
      next = open[Math.min(Math.floor(random() * open.length), open.length - 1)] as number;
    } else {
      next = Math.min(Math.floor(random() * poolSize), poolSize - 1);
    }
    used.add(next);
    indexes.push(next);
  }
  return indexes.sort((a, b) => rarityRank(getTier(a)) - rarityRank(getTier(b)));
}
