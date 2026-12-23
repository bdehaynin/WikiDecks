/**
 * lib/reader-rounds.ts
 * ---------------------------------------------------------------------------
 * The "which article gets more readers?" warm-up on a shared card page: a
 * taste of the game for visitors who have never played. It pays nothing and
 * saves nothing. Pure module - no I/O.
 */

import type { DisplayCard } from '@/lib/card-types';

export const READER_ROUNDS = 3;

/** Closer counts than this can swap places between two measurements. */
const CLEAR_GAP = 1.15;

export type ReaderRound = readonly [DisplayCard, DisplayCard];

/** How many times more readers one card has than the other (always 1 or more). */
function gap(a: DisplayCard, b: DisplayCard): number {
  return Math.max(a.pageviews, b.pageviews) / Math.min(a.pageviews, b.pageviews);
}

/** The card with the readership closest to `card`'s, while still clearly apart. */
function closest(card: DisplayCard, others: readonly DisplayCard[]): DisplayCard | null {
  return others
    .filter((other) => gap(card, other) >= CLEAR_GAP)
    .reduce<DisplayCard | null>(
      (best, other) => (best && gap(card, best) <= gap(card, other) ? best : other),
      null,
    );
}

/**
 * The shared card against its closest rival, then rounds between other cards.
 * No card plays twice, and the side of each card depends on the round, not on
 * the answer. Empty when the shared card cannot play: its readership is
 * unknown, or its picture may be blurred.
 */
export function readerRounds(card: DisplayCard, pool: readonly DisplayCard[]): ReaderRound[] {
  if (card.isSensitive || card.pageviews <= 0) return [];
  let left = pool.filter(
    (other) => other.wikiTitle !== card.wikiTitle && other.pageviews > 0 && !other.isSensitive,
  );
  const rounds: ReaderRound[] = [];
  let next: DisplayCard | undefined = card;
  while (next && rounds.length < READER_ROUNDS) {
    const current: DisplayCard = next;
    left = left.filter((other) => other !== current);
    const rival = closest(current, left);
    if (rival) {
      rounds.push([current, rival]);
      left = left.filter((other) => other !== rival);
    } else if (current === card) {
      return [];
    }
    next = left[0];
  }
  return rounds;
}

/** Index of the card with more readers. */
export function mostRead([first, second]: ReaderRound): 0 | 1 {
  return first.pageviews > second.pageviews ? 0 : 1;
}
