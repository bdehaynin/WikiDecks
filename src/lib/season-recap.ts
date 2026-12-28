/**
 * lib/season-recap.ts
 * ---------------------------------------------------------------------------
 * "Your first season": the player's year on WikiDecks, told as a few story
 * slides that end on a summary to share. Pure module - no I/O.
 *
 * The server gathers raw counts (`lib/server/season-recap.ts`); this module
 * turns them into slides, picks a playful title for the player, and decides
 * when the recap is on offer. Only the player's own activity is ever shown.
 */

import type { DisplayCard } from './card-types';
import { formatCount } from './format';
import { EXCLUDED_COLLECTION_SET_PATTERNS, isMaintenanceCategory } from './categories/popular';

/** The recap is offered from December 1st through January 15th (UTC). */
export function isRecapSeason(now: Date): boolean {
  const month = now.getUTCMonth();
  return month === 11 || (month === 0 && now.getUTCDate() <= 15);
}

/** The year a recap covers: January's recap still looks back on last year. */
export function recapYear(now: Date): number {
  return now.getUTCMonth() === 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
}

export interface RecapCounts {
  year: number;
  username: string;
  /** Copies received this year (packs, trades, crafting). */
  cardsCollected: number;
  /** Distinct articles owned today. */
  uniqueOwned: number;
  battlesWon: number;
  tradesCompleted: number;
  auctionsSold: number;
  /** Articles this player was the first in the world to pull. */
  worldFirsts: number;
  /** Category names of every card received this year, one entry per copy. */
  categories: string[];
  /** The first card of the year and the rarest one, when any. */
  firstCard: DisplayCard | null;
  bestCard: DisplayCard | null;
  /** ISO date of the account's creation. */
  joinedAt: string;
}

export type RecapSlide =
  | { kind: 'intro'; title: string; line: string }
  | { kind: 'stat'; value: number; label: string; line: string; icon?: RecapStatIcon }
  | { kind: 'card'; label: string; line: string; card: DisplayCard }
  | { kind: 'title'; value: string; line: string }
  | { kind: 'summary' };

/** Which picture a stat slide carries. */
export type RecapStatIcon = 'cards' | 'firsts' | 'battles' | 'deals';

export interface SeasonRecap {
  year: number;
  username: string;
  /** "Your first season" when the account was created this year. */
  heading: string;
  /** True when the account was created in the recap's year. */
  firstSeason: boolean;
  persona: { title: string; line: string };
  favouriteCategory: string | null;
  slides: RecapSlide[];
  totals: {
    cardsCollected: number;
    uniqueOwned: number;
    battlesWon: number;
    tradesCompleted: number;
    auctionsSold: number;
    worldFirsts: number;
  };
  firstCard: DisplayCard | null;
  bestCard: DisplayCard | null;
}

/**
 * True for a category worth naming as a player's favourite corner: a real
 * subject, not Wikipedia housekeeping ("Articles with short description",
 * "Geography stubs") or a person's identity.
 */
export function isTopicalCategory(category: string): boolean {
  const name = category.trim();
  if (!name || isMaintenanceCategory(name)) return false;
  if (/\bstubs?\b/i.test(name)) return false;
  return !EXCLUDED_COLLECTION_SET_PATTERNS.some((pattern) => pattern.test(name));
}

/** Cards of one subject that make it a favourite: one or two are chance. */
const FAVOURITE_CARDS = 3;

/** "1939 conflicts", "Cars introduced in 1970", "20th-century ...": a date, not an interest. */
const DATED = /\b\d{3,4}\b|\bcentury\b/i;

/**
 * The subject the player's cards share most, ties broken alphabetically for a stable answer.
 * Null when none stands out: ten cards about ten subjects have no favourite.
 */
export function favouriteCategory(categories: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const category of categories) {
    const name = category.trim();
    if (isTopicalCategory(name) && !DATED.test(name)) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = FAVOURITE_CARDS - 1;
  for (const [name, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

/**
 * A friendly title from what the player did most. Each activity is weighted
 * so that one battle or trade counts like a handful of cards.
 */
export function recapPersona(
  counts: Pick<
    RecapCounts,
    'cardsCollected' | 'battlesWon' | 'tradesCompleted' | 'auctionsSold' | 'worldFirsts'
  >,
): { title: string; line: string } {
  const scores: Array<[string, number, string]> = [
    ['The Collector', counts.cardsCollected, 'You opened your way through the encyclopedia.'],
    ['The Quiz Champion', counts.battlesWon * 10, 'Nobody out-read you in a battle.'],
    ['The Dealmaker', counts.tradesCompleted * 15, 'Your trades kept the community moving.'],
    ['The Auctioneer', counts.auctionsSold * 12, 'The auction house knew your name.'],
    ['The Pioneer', counts.worldFirsts * 8, 'You found articles nobody had pulled before.'],
  ];
  const [title, score, line] = scores.reduce((best, entry) => (entry[1] > best[1] ? entry : best));
  if (score === 0) return { title: 'The Newcomer', line: 'Your story is only beginning.' };
  return { title, line };
}

export type RecapStatLabel =
  'Cards' | 'Articles' | 'World firsts' | 'Battles won' | 'Trades' | 'Auctions sold';

/** The numbers of a season worth showing: cards and articles always, the rest when there are any. */
export function recapStats({ totals }: Pick<SeasonRecap, 'totals'>): [RecapStatLabel, number][] {
  const stats: [RecapStatLabel, number][] = [
    ['Cards', totals.cardsCollected],
    ['Articles', totals.uniqueOwned],
    ['World firsts', totals.worldFirsts],
    ['Battles won', totals.battlesWon],
    ['Trades', totals.tradesCompleted],
    ['Auctions sold', totals.auctionsSold],
  ];
  return stats.filter(([, value], position) => position < 2 || value > 0);
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export function buildSeasonRecap(counts: RecapCounts): SeasonRecap {
  const joinedThisYear = new Date(counts.joinedAt).getUTCFullYear() === counts.year;
  const heading = joinedThisYear ? 'Your first season' : `Your ${counts.year} season`;
  const persona = recapPersona(counts);
  const category = favouriteCategory(counts.categories);

  const slides: RecapSlide[] = [
    {
      kind: 'intro',
      title: heading,
      line: `${counts.year} on WikiDecks, ${counts.username}. Let's look back.`,
    },
  ];
  if (counts.firstCard) {
    slides.push({
      kind: 'card',
      label: 'Where it all started',
      line: `Your first card of ${counts.year}.`,
      card: counts.firstCard,
    });
  }
  slides.push({
    kind: 'stat',
    value: counts.cardsCollected,
    icon: 'cards',
    label: plural(counts.cardsCollected, 'card collected', 'cards collected'),
    line:
      counts.uniqueOwned > 0
        ? `${counts.uniqueOwned} different ${plural(counts.uniqueOwned, 'article', 'articles')} in your collection today.`
        : 'Every collection starts with one pack.',
  });
  if (category) {
    slides.push({
      kind: 'title',
      value: category,
      line: 'The part of Wikipedia you kept coming back to.',
    });
  }
  if (counts.bestCard && counts.bestCard.id !== counts.firstCard?.id) {
    slides.push({
      kind: 'card',
      label: 'Your best pull',
      line: `${counts.bestCard.rarityLabel}, the rarest card you found in ${counts.year}.`,
      card: counts.bestCard,
    });
  }
  if (counts.worldFirsts > 0) {
    slides.push({
      kind: 'stat',
      value: counts.worldFirsts,
      icon: 'firsts',
      label: plural(counts.worldFirsts, 'world first', 'world firsts'),
      line: 'Articles you were the very first player to pull.',
    });
  }
  if (counts.battlesWon > 0) {
    slides.push({
      kind: 'stat',
      value: counts.battlesWon,
      icon: 'battles',
      label: plural(counts.battlesWon, 'battle won', 'battles won'),
      line: 'Knowledge is power, and you proved it.',
    });
  }
  const deals = counts.tradesCompleted + counts.auctionsSold;
  if (deals > 0) {
    // A kind the player never used is left out, like every other zero in the recap.
    const kinds = [
      counts.tradesCompleted &&
        `${counts.tradesCompleted} ${plural(counts.tradesCompleted, 'trade', 'trades')}`,
      counts.auctionsSold &&
        `${counts.auctionsSold} ${plural(counts.auctionsSold, 'auction', 'auctions')} sold`,
    ].filter(Boolean);
    slides.push({
      kind: 'stat',
      value: deals,
      icon: 'deals',
      label: plural(deals, 'deal made', 'deals made'),
      line: `${kinds.join(' and ')}.`,
    });
  }
  slides.push({ kind: 'title', value: persona.title, line: persona.line });
  slides.push({ kind: 'summary' });

  return {
    year: counts.year,
    username: counts.username,
    heading,
    firstSeason: joinedThisYear,
    persona,
    favouriteCategory: category,
    slides,
    totals: {
      cardsCollected: counts.cardsCollected,
      uniqueOwned: counts.uniqueOwned,
      battlesWon: counts.battlesWon,
      tradesCompleted: counts.tradesCompleted,
      auctionsSold: counts.auctionsSold,
      worldFirsts: counts.worldFirsts,
    },
    firstCard: counts.firstCard,
    bestCard: counts.bestCard,
  };
}

/** The heading other players read on a shared recap: "ada's first season". */
export function sharedRecapHeading(recap: Pick<SeasonRecap, 'username' | 'year' | 'firstSeason'>) {
  return `${recap.username}'s ${recap.firstSeason ? 'first season' : `${recap.year} season`}`;
}

/** A shared recap covers a past or current year, never one still to come. */
export function isShareableRecapYear(year: number, now: Date): boolean {
  return Number.isInteger(year) && year >= 2024 && year <= now.getUTCFullYear();
}

/** The totals in one line: "120 cards collected, 3 battles won, 2 world firsts". */
function totalsLine(recap: SeasonRecap): string {
  const parts = [`${formatCount(recap.totals.cardsCollected, 'card')} collected`];
  if (recap.totals.battlesWon > 0)
    parts.push(`${formatCount(recap.totals.battlesWon, 'battle')} won`);
  if (recap.totals.worldFirsts > 0)
    parts.push(formatCount(recap.totals.worldFirsts, 'world first'));
  return parts.join(', ');
}

/** The line a player's share sheet carries; the link to their recap page goes with it. */
export function recapShareText(recap: SeasonRecap): string {
  const season = recap.firstSeason ? 'My first season' : `My ${recap.year} season`;
  return `${season} on WikiDecks: ${totalsLine(recap)}. I'm ${recap.persona.title}.`;
}

/** The link preview text of a shared recap page. */
export function sharedRecapDescription(recap: SeasonRecap): string {
  return `${recap.persona.title} on WikiDecks: ${totalsLine(recap)}.`;
}
