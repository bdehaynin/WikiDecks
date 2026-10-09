'use client';

/**
 * components/catalog-view.tsx
 * ---------------------------------------------------------------------------
 * The global encyclopedia: every discoverable card, filterable by rarity
 * and permissive text search. Public — no session needed.
 *
 * Cards here are catalogue entries, not owned copies: no favourites, no
 * actions, just the dex.
 */

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Loader2, Search, Sparkles } from 'lucide-react';

import {
  discoverCard,
  errorMessage,
  getCatalogue,
  toDisplayCard,
  type PurchasedCard,
  type WikipediaSuggestionView,
} from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_TEXT } from '@/lib/rarity-styles';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { WikiCard } from './wiki-card';
import { CardDetailsModal } from './cards/card-details-modal';
import { usePlayer } from './player-provider';

const SEARCH_DEBOUNCE_MS = 300;
const PAGE_LIMIT = 60;

export function CatalogView() {
  const { isPro } = usePlayer();
  const [details, setDetails] = useState<DisplayCard | null>(null);
  const [cards, setCards] = useState<PurchasedCard[]>([]);
  const [countByRarity, setCountByRarity] = useState<Record<string, number>>({});
  const [totalCount, setTotalCount] = useState(0);
  const [suggestions, setSuggestions] = useState<WikipediaSuggestionView[]>([]);
  const [discovering, setDiscovering] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [rarity, setRarity] = useState<RarityTier | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(
    async (nextOffset: number, append: boolean) => {
      setError(null);
      setIsLoading(true);
      try {
        const result = await getCatalogue({
          q: debouncedSearch,
          rarity,
          limit: PAGE_LIMIT,
          offset: nextOffset,
        });
        setCards((prev) => (append ? [...prev, ...result.cards] : result.cards));
        setCountByRarity(result.countByRarity);
        setTotalCount(result.totalCount);
        // Live Wikipedia titles only ride the first page: deeper pages are
        // catalogue territory, not discovery territory.
        setSuggestions(append ? [] : (result.suggestions ?? []));
      } catch (cause) {
        setError(errorMessage(cause, 'Could not load the catalogue.'));
      } finally {
        setIsLoading(false);
      }
    },
    [debouncedSearch, rarity],
  );

  useEffect(() => {
    void load(0, false);
  }, [load]);

  /** Mint a live suggestion into a playable card and open it. */
  async function discover(title: string) {
    if (discovering) return;
    setDiscovering(title);
    setError(null);
    try {
      const result = await discoverCard(title);
      setDetails(toDisplayCard(result.card));
      // The minted card now lives in the database: refresh the grid so it
      // sits among the catalogue instead of only in the modal.
      await load(0, false);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not discover that card.'));
    } finally {
      setDiscovering(null);
    }
  }

  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {RARITY_TIERS.map((tier) => (
          <button
            key={tier}
            type="button"
            onClick={() => setRarity(rarity === tier ? null : tier)}
            aria-pressed={rarity === tier}
            className={cn(
              'rounded-lg p-2.5 text-left ring-1 ring-inset transition-colors',
              rarity === tier
                ? 'bg-white/10 ring-slate-400'
                : 'bg-surface-raised/60 ring-surface-border hover:text-slate-200',
            )}
          >
            <dt className={cn('text-[11px] font-medium', RARITY_TEXT[tier])}>
              {RARITY_LABELS[tier]}
            </dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-white">
              {formatNumber(countByRarity[tier] ?? 0)}
            </dd>
          </button>
        ))}
      </dl>

      <div className="panel p-4">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search title or article text…"
            aria-label="Search the catalogue"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      ) : null}

      {isLoading && cards.length === 0 ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">Loading catalogue</span>
        </div>
      ) : cards.length > 0 ? (
        <>
          <ul
            className={cn(
              'grid grid-cols-1 gap-4 transition-opacity sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
              isLoading && 'opacity-60',
            )}
          >
            {cards.map((card) => (
              <li key={card.id}>
                <WikiCard card={toDisplayCard(card)} onSelect={setDetails} />
              </li>
            ))}
          </ul>
          <p className="text-center text-xs text-slate-500">
            Showing {formatNumber(cards.length)} of {formatNumber(totalCount)} known cards.
          </p>
          {cards.length < totalCount ? (
            <div className="text-center">
              <button
                type="button"
                onClick={() => void load(cards.length, true)}
                disabled={isLoading}
                className="btn-ghost"
              >
                {isLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Show more ({formatNumber(totalCount - cards.length)} remaining)
              </button>
            </div>
          ) : null}
          <DiscoveryList
            suggestions={suggestions}
            discovering={discovering}
            onDiscover={(title) => void discover(title)}
          />
        </>
      ) : suggestions.length > 0 ? (
        <>
          <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
            <BookOpen className="h-9 w-9 text-slate-600" aria-hidden />
            <h2 className="text-lg font-semibold text-white">Nothing in the catalogue matches</h2>
            <p className="max-w-md text-sm text-slate-400">
              Try a different search term or widen the rarity filter — or mint it below.
            </p>
          </div>
          <DiscoveryList
            suggestions={suggestions}
            discovering={discovering}
            onDiscover={(title) => void discover(title)}
          />
        </>
      ) : (
        <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
          <BookOpen className="h-9 w-9 text-slate-600" aria-hidden />
          <h2 className="text-lg font-semibold text-white">Nothing in the catalogue matches</h2>
          <p className="max-w-md text-sm text-slate-400">
            Try a different search term or widen the rarity filter.
          </p>
        </div>
      )}

      {details ? (
        <CardDetailsModal
          card={details}
          owner={null}
          isPro={isPro}
          onClose={() => setDetails(null)}
          onChanged={() => {}}
        />
      ) : null}
    </div>
  );
}

/**
 * Live Wikipedia titles beyond the stored catalogue. Each row carries the
 * discover badge: minting persists the card (upsert — repeats converge)
 * and opens it, so an unseeded topic becomes playable in one click.
 */
function DiscoveryList({
  suggestions,
  discovering,
  onDiscover,
}: {
  suggestions: WikipediaSuggestionView[];
  discovering: string | null;
  onDiscover: (title: string) => void;
}) {
  if (suggestions.length === 0) return null;
  return (
    <section className="panel space-y-2 p-4" aria-label="Wikipedia discoveries">
      <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
        <Sparkles className="h-4 w-4 text-amber-400" aria-hidden />
        Beyond the catalogue
      </h3>
      <ul className="space-y-2">
        {suggestions.map((suggestion) => {
          const busy = discovering === suggestion.title;
          return (
            <li
              key={suggestion.title}
              className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-100">
                  {suggestion.title}
                </span>
                {suggestion.description ? (
                  <span className="block truncate text-xs text-slate-500">
                    {suggestion.description}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                onClick={() => onDiscover(suggestion.title)}
                disabled={discovering !== null}
                className="btn-ghost !px-3 !py-1.5 text-xs"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden />
                )}
                {busy ? 'Minting…' : 'Découvrir cette carte Wikipédia'}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
