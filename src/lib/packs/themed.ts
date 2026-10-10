/**
 * lib/packs/themed.ts
 * ---------------------------------------------------------------------------
 * Collection-themed booster packs.
 *
 * Each theme targets one Wikipedia category (`category`): every card a
 * themed pack deals carries that category in its metadata, so collectors
 * chase sets instead of the global pool. Themes cost more than a random
 * booster of the same size - targeting is the premium.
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
  /**
   * Wikipedia categories that qualify a card, any-of. Lists stay short and
   * use well-established category names - every dealt card must carry at
   * least one, so near-miss substrings never leak into the pool (matching is
   * exact per entry, case-insensitive).
   */
  categories: string[];
  /** Coin price for 5 targeted cards. */
  cost: number;
  /** Cards dealt per pack. */
  cardCount: number;
  /** Permanent shop listing, or the rotating spotlight. */
  kind: 'core' | 'featured';
}

/** Cards dealt per themed pack. */
export const THEMED_PACK_CARD_COUNT = 5;

/**
 * Premium over a random 5-card booster: the Frontier Pack (750 coins) is
 * the closest random equivalent, and targeting roughly doubles its value.
 */
export const THEMED_PACK_COST = 1_200;

function theme(
  slug: string,
  name: string,
  categories: string[],
  blurb: string,
  kind: ThemedPack['kind'],
): ThemedPack {
  return {
    slug,
    name,
    categories,
    cost: THEMED_PACK_COST,
    cardCount: THEMED_PACK_CARD_COUNT,
    blurb,
    kind,
  };
}

/**
 * Four permanent core domains. Category lists use long-lived, top-level
 * Wikipedia categories so the pools stay populated as the catalogue grows.
 */
export const CORE_THEMED_PACKS: readonly ThemedPack[] = [
  theme(
    'science-tech',
    'Science & Tech',
    ['Science', 'Technology', 'Physics', 'Computer science'],
    'Labs, machines and the ideas that rewired the world.',
    'core',
  ),
  theme(
    'history-civilizations',
    'History & Civilizations',
    ['History', 'Ancient history', 'Ancient Greece', 'Archaeology'],
    'Empires, revolutions and the people who made them.',
    'core',
  ),
  theme(
    'nature-universe',
    'Nature & Universe',
    ['Nature', 'Astronomy', 'Biology', 'Space exploration'],
    'From double helixes to deep fields.',
    'core',
  ),
  theme(
    'arts-pop-culture',
    'Arts & Pop Culture',
    ['Art', 'Music', 'Film', 'Literature', 'Popular culture'],
    'Novels, records, films and the icons behind them.',
    'core',
  ),
];

/** Rotating spotlight pool - one featured per week (see `featuredTheme`). */
export const FEATURED_THEMED_PACKS: readonly ThemedPack[] = [
  theme(
    'ancient-greece',
    'Ancient Greece',
    ['Ancient Greece'],
    'Philosophers, city-states and myths from the classical world.',
    'featured',
  ),
  theme(
    'cheeses-of-the-world',
    'Cheeses of the World',
    ['Cheeses'],
    'Aged, blue, stretched and stinking - the dairy aisle as a set.',
    'featured',
  ),
  theme(
    'quantum-physics',
    'Quantum Physics',
    ['Quantum mechanics'],
    'Superposition, entanglement and the scientists who tamed them.',
    'featured',
  ),
  theme(
    'space-exploration',
    'Space Exploration',
    ['Space exploration'],
    'Missions, probes and the people who rode fire into orbit.',
    'featured',
  ),
];

export const THEMED_PACKS: readonly ThemedPack[] = [...CORE_THEMED_PACKS, ...FEATURED_THEMED_PACKS];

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

/** True when the card carries any of the theme's categories. */
export function matchesTheme(
  categories: readonly string[],
  themePack: Pick<ThemedPack, 'categories'>,
): boolean {
  const wanted = new Set(themePack.categories.map(normaliseCategory));
  return categories.some((entry) => wanted.has(normaliseCategory(entry)));
}

/** Keep only pool cards carrying one of the theme's categories. */
export function filterThemePool<T extends { categories: readonly string[] }>(
  pool: readonly T[],
  themePack: Pick<ThemedPack, 'categories'>,
): T[] {
  return pool.filter((card) => matchesTheme(card.categories, themePack));
}

/** Length of the featured rotation in milliseconds (one week). */
export const FEATURED_ROTATION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * This week's featured theme. Pure function of the clock - no cron, no
 * stored state: every server and the shop UI agree on the spotlight for any
 * date, and rotation boundaries fall on Thursday 00:00 UTC (epoch weeks).
 */
export function featuredTheme(now: number = Date.now()): ThemedPack {
  const index = Math.floor(now / FEATURED_ROTATION_MS) % FEATURED_THEMED_PACKS.length;
  return FEATURED_THEMED_PACKS[index] as ThemedPack;
}

/**
 * Deal `count` distinct pool cards in ascending rarity order.
 *
 * Uniform within the theme (no rarity weights - the theme *is* the loot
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
