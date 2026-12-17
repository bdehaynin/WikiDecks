/**
 * lib/server/trending.ts
 * ---------------------------------------------------------------------------
 * Today's trending articles, read once per UTC day from Wikipedia's featured
 * feed and kept in memory for the day. Every read is best-effort: when the
 * feed can't be reached, nothing is trending and battles pay as usual.
 */

import 'server-only';

import { prisma } from '@/lib/prisma';
import { pickTrendingArticles, trendingKey, type TrendingArticle } from '@/lib/trending';
import { getFeaturedFeed } from '@/lib/wikipedia';

const DAY_MS = 24 * 60 * 60 * 1000;

const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
/** A deck lock never waits longer than this on Wikipedia. */
const MAX_WAIT_MS = 2_500;

let cached: { day: string; articles: TrendingArticle[]; until: number } | null = null;
let inflight: { day: string; promise: Promise<TrendingArticle[]> } | null = null;

function dayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Test hook: forget the day's list. */
export function resetTrendingCache(): void {
  cached = null;
  inflight = null;
}

async function loadTrending(now: Date, day: string): Promise<TrendingArticle[]> {
  try {
    // The most-read list for a day appears once that day is over, so early
    // in the UTC day the previous day's feed carries the latest list.
    let feed = await getFeaturedFeed(now);
    if (feed.mostRead.length === 0) feed = await getFeaturedFeed(new Date(now.getTime() - DAY_MS));
    const articles = pickTrendingArticles(feed.mostRead, now);
    cached = { day, articles, until: Number.POSITIVE_INFINITY };
    return articles;
  } catch (error) {
    console.warn('[trending] feed unavailable:', error);
    // Don't ask again on every battle while Wikipedia is unreachable.
    cached = { day, articles: [], until: now.getTime() + RETRY_AFTER_FAILURE_MS };
    return [];
  } finally {
    inflight = null;
  }
}

export async function getTrendingToday(now: Date = new Date()): Promise<TrendingArticle[]> {
  const day = dayKey(now);
  if (cached?.day === day && now.getTime() < cached.until) return cached.articles;
  if (inflight?.day !== day) inflight = { day, promise: loadTrending(now, day) };
  // A slow feed never holds up a battle: past the wait, nothing is trending
  // for this request, and the list lands in the cache for the next one.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<TrendingArticle[]>((resolve) => {
    timer = setTimeout(() => resolve([]), MAX_WAIT_MS);
  });
  try {
    return await Promise.race([inflight.promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Comparable keys of today's trending titles. */
export async function trendingTitleKeys(now: Date = new Date()): Promise<Set<string>> {
  return new Set((await getTrendingToday(now)).map((article) => trendingKey(article.title)));
}

export interface TrendingCardView extends TrendingArticle {
  owned: boolean;
}

/**
 * Trending articles that are cards in the game and not flagged sensitive,
 * with whether the player owns one. Capped for the battle page panel.
 */
export async function trendingCardsFor(
  userId: string | null,
  limit = 12,
  now: Date = new Date(),
): Promise<TrendingCardView[]> {
  const articles = await getTrendingToday(now);
  if (articles.length === 0) return [];
  const cards = await prisma.card.findMany({
    where: { wikiTitle: { in: articles.map((article) => article.title) }, isSensitive: false },
    select: { id: true, wikiTitle: true },
  });
  const cardByKey = new Map(cards.map((card) => [trendingKey(card.wikiTitle), card.id]));
  const ownedIds = userId
    ? new Set(
        (
          await prisma.userCard.findMany({
            where: { userId, cardId: { in: cards.map((card) => card.id) } },
            select: { cardId: true },
            distinct: ['cardId'],
          })
        ).map((row) => row.cardId),
      )
    : new Set<string>();
  return articles
    .filter((article) => cardByKey.has(trendingKey(article.title)))
    .slice(0, limit)
    .map((article) => ({
      ...article,
      owned: ownedIds.has(cardByKey.get(trendingKey(article.title))!),
    }));
}
