/**
 * lib/contests.ts
 * ---------------------------------------------------------------------------
 * Weekly themed contests. Pure module - no I/O.
 *
 * Every week (Monday 00:00 UTC to the next Monday, the same week as the
 * weekly players board) has one theme: a family of cards such as Science &
 * Technology, or "this week's Wikipedia trends". Players score by adding NEW
 * cards of the theme to their collection during the week (from packs, the
 * market, trades or crafting): each card counts once, the first time the
 * player owns it, and rarer cards score more. Copies of a card the player
 * already owned before the week score nothing, so duplicates can't be farmed.
 *
 * When the week ends, everyone with at least `CONTEST_MIN_POINTS` earns
 * WikiCoins, and the top 10 also get a prize pack of the theme's cards,
 * delivered straight to their collection. Game-run players never rank.
 *
 * The theme comes from the date alone (`contestThemeForWeek`), so there is
 * nothing to schedule: the Monday job only pays out the week that ended.
 */

import type { RarityTier } from './scoring';

export interface ContestTheme {
  /** Stable id, stored with each week's results. */
  slug: string;
  name: string;
  /** One line telling players what to collect. */
  blurb: string;
  /**
   * `pack`: cards whose `themedPackKeys` holds `slug` (the eight broad
   * collection themes). `trending`: cards whose article was among
   * Wikipedia's most-read on any day of the week.
   */
  kind: 'pack' | 'trending';
}

function packTheme(slug: string, name: string, blurb: string): ContestTheme {
  return { slug, name, blurb, kind: 'pack' };
}

export const TRENDING_CONTEST_SLUG = 'wikipedia-trends';

const TRENDING: ContestTheme = {
  slug: TRENDING_CONTEST_SLUG,
  name: "This week's Wikipedia trends",
  blurb: 'Collect the articles the world is reading this week. New trends join every day.',
  kind: 'trending',
};

/**
 * The rotation, one entry per week, repeated forever. Every third week is
 * the trends contest; the other weeks walk through the eight broad themes.
 */
export const CONTEST_ROTATION: readonly ContestTheme[] = [
  packTheme(
    'science-technology',
    'Science & Technology',
    'Discoveries, inventions, planets and machines.',
  ),
  TRENDING,
  packTheme('history-society', 'History & Society', 'Empires, wars, laws and beliefs.'),
  packTheme('nature-environment', 'Nature & Environment', 'Animals, plants and landscapes.'),
  TRENDING,
  packTheme('arts-entertainment', 'Arts & Entertainment', 'Music, film, books and games.'),
  packTheme('places-travel', 'Places & Travel', 'Countries, cities and journeys.'),
  TRENDING,
  packTheme('health-education-sport', 'Health, Education & Sport', 'Medicine, schools and sport.'),
  packTheme(
    'built-world-transport',
    'Built World & Transport',
    'Landmarks, bridges, trains and planes.',
  ),
  TRENDING,
  packTheme('food-everyday-culture', 'Food & Everyday Culture', 'Food, fashion and languages.'),
];

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Monday 2026-12-14 00:00 UTC: week 0 of the rotation (Science & Technology). */
export const CONTEST_EPOCH_MS = Date.UTC(2026, 11, 14);

/** The theme of the week that starts at `weekStartMs` (a Monday 00:00 UTC). */
export function contestThemeForWeek(weekStartMs: number): ContestTheme {
  const index = Math.floor((weekStartMs - CONTEST_EPOCH_MS) / WEEK_MS);
  const size = CONTEST_ROTATION.length;
  return CONTEST_ROTATION[((index % size) + size) % size]!;
}

/** Contest points for one new card of the theme, by rarity. */
export const CONTEST_POINTS_BY_RARITY: Record<RarityTier, number> = {
  COMMON: 1,
  PC: 2,
  RARE: 3,
  SUPER_RARE: 5,
  ULTRA_RARE: 10,
  LEGENDARY: 25,
};

/** Points needed to earn anything (two Super Rares, or ten Commons). */
export const CONTEST_MIN_POINTS = 10;

/** How many rows the public contest board shows. */
export const CONTEST_BOARD_SIZE = 20;

export interface ContestPrize {
  coins: number;
  /** Rarity of each card in the prize pack, best first; empty for coins only. */
  pack: RarityTier[];
}

/** Prizes for 1st, 2nd and 3rd place. */
export const CONTEST_PODIUM_PRIZES: readonly ContestPrize[] = [
  { coins: 500, pack: ['LEGENDARY', 'ULTRA_RARE', 'SUPER_RARE', 'SUPER_RARE', 'RARE'] },
  { coins: 300, pack: ['ULTRA_RARE', 'SUPER_RARE', 'SUPER_RARE', 'RARE', 'RARE'] },
  { coins: 200, pack: ['ULTRA_RARE', 'SUPER_RARE', 'RARE', 'RARE', 'RARE'] },
];

/** Prize for 4th to 10th place. */
export const CONTEST_TOP_TEN_PRIZE: ContestPrize = {
  coins: 100,
  pack: ['SUPER_RARE', 'RARE', 'RARE'],
};

/** Last rank that wins a prize pack. */
export const CONTEST_PACK_RANKS = 10;

/** Prize for everyone else at or above `CONTEST_MIN_POINTS`. */
export const CONTEST_PARTICIPATION_PRIZE: ContestPrize = { coins: 25, pack: [] };

const NO_PRIZE: ContestPrize = { coins: 0, pack: [] };

/** What finishing `rank` (1-based) with `score` points wins. */
export function contestPrize(rank: number, score: number): ContestPrize {
  if (rank < 1 || score < CONTEST_MIN_POINTS) return NO_PRIZE;
  const podium = CONTEST_PODIUM_PRIZES[rank - 1];
  if (podium) return podium;
  if (rank <= CONTEST_PACK_RANKS) return CONTEST_TOP_TEN_PRIZE;
  return CONTEST_PARTICIPATION_PRIZE;
}
