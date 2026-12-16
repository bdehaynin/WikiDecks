/**
 * lib/trending.ts
 * ---------------------------------------------------------------------------
 * "Trending today": the articles Wikipedia readers opened most yesterday,
 * from the daily featured feed. Pure module - no I/O.
 *
 * A card whose article is trending wears a flame, and a battle won with
 * trending cards in the deck pays a small bonus per card. The list leaves
 * out articles about recent deaths and killings, so a sad news day never
 * turns into a game bonus. Sensitive cards are also left out (checked
 * where the cards are read).
 */

/** Extra coins per trending card in the winner's deck. */
export const TRENDING_WIN_BONUS = 5;

/** How many of the day's most-read articles count as trending. */
export const TRENDING_LIMIT = 50;

export interface TrendingArticle {
  title: string;
  displayTitle: string;
  views: number;
  rank: number;
}

/** Comparable form of an article title: spaces, case-folded. */
export function trendingKey(title: string): string {
  return title.replace(/_/g, ' ').trim().toLocaleLowerCase('en');
}

const DEATH_TITLE = /^(deaths? (in|of)|killing of|murder of|assassination of|funeral of)\b/i;

/**
 * True for a short description whose life span closes this year or last
 * year, e.g. "American actor (1950–2026)": the article is in the news
 * because the person died.
 */
export function describesRecentDeath(description: string, now: Date): boolean {
  const year = now.getUTCFullYear();
  const match = /(?:\d{3,4}|c\.\s*\d{3,4})\s*[–-]\s*(\d{4})\s*\)?\s*$/.exec(description.trim());
  if (!match) return /\bdied\b|\bdeath\b/i.test(description);
  const end = Number(match[1]);
  return end === year || end === year - 1;
}

export function pickTrendingArticles(
  mostRead: ReadonlyArray<TrendingArticle & { description?: string }>,
  now: Date,
  limit = TRENDING_LIMIT,
): TrendingArticle[] {
  return mostRead
    .filter(
      (article) =>
        !DEATH_TITLE.test(article.title) && !describesRecentDeath(article.description ?? '', now),
    )
    .slice(0, limit)
    .map(({ title, displayTitle, views, rank }) => ({ title, displayTitle, views, rank }));
}

/** Bonus coins for the winner's deck: one bonus per trending card. */
export function trendingBonus(deck: ReadonlyArray<{ trending?: boolean }>): number {
  return deck.reduce((sum, card) => sum + (card.trending ? TRENDING_WIN_BONUS : 0), 0);
}
