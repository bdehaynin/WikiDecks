/**
 * lib/bot-deck.ts
 * ---------------------------------------------------------------------------
 * The cards a player run by the game brings to a quick match: about as strong
 * as the deck in front of it and, among those, the articles most people have
 * heard of. The quiz is about these cards, and a question about a village of
 * 300 people is a guess. Pure module - no I/O.
 */

export interface BotDeckCopy {
  id: string;
  cardId: string;
  /** ATK + DEF. */
  power: number;
  pageviews: number;
}

/** How far from the strength asked for a deck may be and still count as even: below, above. */
const EVEN_BELOW = 0.1;
const EVEN_ABOVE = 0.05;
/** The decks are drawn from this many of the best, so a bot does not always bring the same one. */
const DRAWN_FROM = 8;
/** Copies looked at, in the order given: 40 already make 9,880 decks. */
const COPIES_MAX = 40;

/** Summed logarithms, so one famous card does not make up for two nobody knows. */
function fame(trio: readonly BotDeckCopy[]): number {
  return trio.reduce((sum, copy) => sum + Math.log10(1 + Math.max(0, copy.pageviews)), 0);
}

/**
 * Up to `count` decks of three different articles, best known first drawn. When
 * no deck is near the strength asked for, the closest ones.
 */
export function pickBotDecks(
  copies: readonly BotDeckCopy[],
  target: number,
  count = 3,
  random: () => number = Math.random,
): string[][] {
  const pool = copies.slice(0, COPIES_MAX);
  const even: { ids: string[]; fame: number }[] = [];
  const closest: { ids: string[]; gap: number }[] = [];
  for (let i = 0; i < pool.length; i += 1) {
    for (let j = i + 1; j < pool.length; j += 1) {
      if (pool[i]!.cardId === pool[j]!.cardId) continue;
      for (let k = j + 1; k < pool.length; k += 1) {
        const trio = [pool[i]!, pool[j]!, pool[k]!];
        if (trio[2]!.cardId === trio[0]!.cardId || trio[2]!.cardId === trio[1]!.cardId) continue;
        const ids = trio.map((copy) => copy.id);
        const gap = trio.reduce((sum, copy) => sum + copy.power, 0) - target;
        if (gap >= -target * EVEN_BELOW && gap <= target * EVEN_ABOVE) {
          even.push({ ids, fame: fame(trio) });
        } else if (even.length === 0) {
          closest.push({ ids, gap: Math.abs(gap) });
        }
      }
    }
  }
  if (even.length === 0) {
    return closest
      .sort((a, b) => a.gap - b.gap)
      .slice(0, count)
      .map((deck) => deck.ids);
  }
  const best = even.sort((a, b) => b.fame - a.fame).slice(0, Math.max(DRAWN_FROM, count));
  const decks: string[][] = [];
  while (decks.length < count && best.length > 0) {
    decks.push(best.splice(Math.floor(random() * best.length), 1)[0]!.ids);
  }
  return decks;
}
