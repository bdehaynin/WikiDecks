/**
 * lib/packs/themed.ts
 * ---------------------------------------------------------------------------
 * Collection-themed booster packs.
 *
 * The eight broad themes below are retired: the Standard Booster is the only
 * permanent pack, next to the weekly themes of `rotation.ts`. Cards still
 * carry their memberships (`themedPackKeys`, `primaryThemedPackKey`), derived
 * from a versioned Wikipedia category graph lookup; `categories` are the
 * family roots shown for explanation.
 */

import type { RarityTier } from '../scoring';

export interface ThemedPack {
  /** Stable slug used in `POST /api/packs/open-themed` and PackPurchase rows. */
  slug: string;
  name: string;
  blurb: string;
  /** Root category families used to explain the theme. */
  categories: string[];
  /** Coin price for 5 targeted cards. */
  cost: number;
  /** Cards dealt per pack. */
  cardCount: number;
  /**
   * `core`: the eight broad permanent themes (no longer on sale).
   * `rotating`: a narrow weekly theme from `rotation.ts`.
   */
  kind: 'core' | 'rotating';
  /** Rotating themes only: every pack holds at least one card of this tier or better. */
  guarantee?: RarityTier;
  /** Rotating themes only: the newest theme of the week, sold as the featured pack. */
  featured?: boolean;
  /** Rotating themes only: when the theme leaves the shop (ISO date). */
  endsAt?: string;
  /**
   * Set when `cost` is a discounted price for this player (their first pack
   * of the theme at half price): the usual price, shown struck through.
   */
  fullCost?: number;
}

/** Cards dealt per themed pack. */
export const THEMED_PACK_CARD_COUNT = 5;

/** User-requested entry price for a targeted 5-card booster. */
export const THEMED_PACK_COST = 50;

function theme(slug: string, name: string, categories: string[], blurb: string): ThemedPack {
  return {
    slug,
    name,
    categories,
    cost: THEMED_PACK_COST,
    cardCount: THEMED_PACK_CARD_COUNT,
    blurb,
    kind: 'core',
  };
}

/**
 * The eight broad themes, no longer on sale. Memberships come from taxonomy
 * v1's category graph assignment and overlap where themes tie.
 */
export const CORE_THEMED_PACKS: readonly ThemedPack[] = [
  theme(
    'nature-environment',
    'Nature & Environment',
    ['Animals', 'Plants', 'Fungi', 'Geology'],
    'Wildlife, living systems and the landscapes beneath them.',
  ),
  theme(
    'science-technology',
    'Science & Technology',
    [
      'Astronomy',
      'Space exploration',
      'Science',
      'Physics',
      'Chemistry',
      'Biology',
      'Mathematics',
      'Computer science',
      'Technology',
      'Engineering',
    ],
    'Discoveries, inventions and the ideas that explain our world.',
  ),
  theme(
    'history-society',
    'History & Society',
    [
      'History',
      'Archaeology',
      'Ancient history',
      'Wars',
      'Empires',
      'Politics',
      'Law',
      'Society',
      'Religion',
      'Economics',
    ],
    'Civilizations, beliefs and the forces that shape societies.',
  ),
  theme(
    'health-education-sport',
    'Health, Education & Sport',
    ['Health', 'Education', 'Sports', 'Games', 'Sports competitions'],
    'Care, learning, games and sporting achievement.',
  ),
  theme(
    'places-travel',
    'Places & Travel',
    ['Geography', 'Countries', 'Cities', 'Travel'],
    'Places, landscapes and journeys around the world.',
  ),
  theme(
    'built-world-transport',
    'Built World & Transport',
    ['Architecture', 'Buildings and structures', 'Transport'],
    'Landmarks, infrastructure and ways of getting around.',
  ),
  theme(
    'arts-entertainment',
    'Arts & Entertainment',
    [
      'Art',
      'Music',
      'Film',
      'Television',
      'Literature',
      'Theatre',
      'Video games',
      'Popular culture',
    ],
    'Creative works, performance and popular entertainment.',
  ),
  theme(
    'food-everyday-culture',
    'Food & Everyday Culture',
    ['Food and drink', 'Cuisine', 'Culture', 'Fashion', 'Languages'],
    'What people eat, wear, speak and share in daily life.',
  ),
];

/** Compatibility export; the rotating themes live in `rotation.ts`. */
export const FEATURED_THEMED_PACKS: readonly ThemedPack[] = [];

export const THEMED_PACKS: readonly ThemedPack[] = CORE_THEMED_PACKS;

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
