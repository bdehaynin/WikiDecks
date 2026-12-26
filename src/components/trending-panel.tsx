'use client';

/**
 * components/trending-panel.tsx
 * ---------------------------------------------------------------------------
 * "Trending on Wikipedia today" on the battle page: the most-read articles
 * that are cards in the game, the player's own first. A battle won with
 * trending cards in the deck pays a small bonus per card.
 */

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Flame } from 'lucide-react';

import { getTrendingCards } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { matchesBlockedWords } from '@/lib/content-preferences';
import type { TrendingCardView } from '@/lib/server/trending';
import { useBlockedWords } from '@/lib/settings';
import { trendingKey } from '@/lib/trending';

export interface TrendingToday {
  bonus: number;
  articles: TrendingCardView[];
  keys: Set<string>;
}

/** Today's trending cards, loaded once per page view; null until loaded or on error. */
export function useTrendingToday(): TrendingToday | null {
  const [data, setData] = useState<TrendingToday | null>(null);
  useEffect(() => {
    let cancelled = false;
    getTrendingCards()
      .then((result) => {
        if (cancelled) return;
        setData({
          ...result,
          // Deck cards carry their display title, so match on both forms.
          keys: new Set(
            result.articles.flatMap((article) => [
              trendingKey(article.title),
              trendingKey(article.displayTitle),
            ]),
          ),
        });
      })
      .catch(() => {
        // Trending is a bonus, never a blocker: stay quiet when it's missing.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return data;
}

const PANEL_LIMIT = 10;

export function TrendingPanel({ trending }: { trending: TrendingToday | null }) {
  const [words] = useBlockedWords();
  if (!trending) return null;
  const visible = trending.articles
    .filter((article) => !matchesBlockedWords(words, article.displayTitle))
    .sort((a, b) => Number(b.owned) - Number(a.owned) || a.rank - b.rank)
    .slice(0, PANEL_LIMIT);
  if (visible.length === 0) return null;
  const ownedCount = trending.articles.filter((article) => article.owned).length;

  return (
    <section aria-labelledby="trending-heading" className="panel space-y-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="trending-heading"
          className="inline-flex items-center gap-1.5 text-base font-semibold text-ink"
        >
          <Flame className="h-4 w-4 text-orange-500" aria-hidden />
          Trending on Wikipedia today
        </h2>
        <p className="text-xs text-ink-muted">
          +{trending.bonus} WikiCoins per trending card when you win
        </p>
      </div>
      <ul className="flex flex-wrap gap-2">
        {visible.map((article) => (
          <li key={article.title}>
            {/* Opens the card in the Catalog, like a card in search: the player stays in the game. */}
            <Link
              href={`/catalog?q=${encodeURIComponent(article.displayTitle)}`}
              prefetch={false}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                article.owned
                  ? 'bg-orange-500/15 text-orange-800 ring-orange-500/40 hover:bg-orange-500/25 dark:text-orange-200'
                  : 'bg-surface-sunken text-ink-secondary ring-surface-border hover:text-ink',
              )}
            >
              {article.owned ? <Flame className="h-3 w-3" aria-hidden /> : null}
              {article.displayTitle}
              {article.owned ? <span className="sr-only"> (in your collection)</span> : null}
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-xs text-ink-muted">
        {ownedCount > 0
          ? `You own ${ownedCount} of today's trending cards. Put them in your deck for the bonus.`
          : 'None of these are in your collection yet.'}
      </p>
    </section>
  );
}
