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
import { BookOpen, Loader2, Search } from 'lucide-react';

import {
  discoverCard,
  errorMessage,
  getCatalogue,
  searchWikipedia,
  toDisplayCard,
  type PurchasedCard,
  type WikiSuggestion,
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
          {debouncedSearch && !isLoading ? (
            <DiscoverRow
              query={debouncedSearch}
              localCount={totalCount}
              onMinted={(card) => setDetails(toDisplayCard(card))}
              onError={setError}
            />
          ) : null}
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
 * Live Wikipedia fallback for thin catalogue results: when the local
 * search returns fewer than five cards, offer opensearch suggestions with
 * a "mint it" badge. Minting is explicit and rate-limited (sign-in
 * required) — packs and searches never auto-create.
 */
function DiscoverRow({
  query,
  localCount,
  onMinted,
  onError,
}: {
  query: string;
  localCount: number;
  onMinted: (card: PurchasedCard) => void;
  onError: (message: string | null) => void;
}) {
  const [suggestions, setSuggestions] = useState<WikiSuggestion[]>([]);
  const [minting, setMinting] = useState<string | null>(null);

  useEffect(() => {
    if (localCount >= 5) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    void searchWikipedia(query)
      .then((result) => {
        if (!cancelled) setSuggestions(result.suggestions);
      })
      .catch(() => {
        // Local results stand alone when upstream is unreachable.
        if (!cancelled) setSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [query, localCount]);

  if (localCount >= 5 || suggestions.length === 0) return null;

  async function mint(title: string) {
    if (minting) return;
    setMinting(title);
    onError(null);
    try {
      const result = await discoverCard(title);
      onMinted(result.card);
    } catch (cause) {
      onError(errorMessage(cause, 'Could not discover that card.'));
    } finally {
      setMinting(null);
    }
  }

  return (
    <section className="panel space-y-2 p-4" aria-label="Discover on Wikipedia">
      <p className="text-xs text-slate-500">
        Only {localCount} local {localCount === 1 ? 'hit' : 'hits'} — mint one straight from
        Wikipedia:
      </p>
      <ul className="space-y-1.5">
        {suggestions.map((suggestion) => (
          <li key={suggestion.title}>
            <button
              type="button"
              onClick={() => void mint(suggestion.title)}
              disabled={minting !== null}
              className="flex w-full items-center gap-3 rounded-lg bg-surface-sunken px-3 py-2 text-left ring-1 ring-surface-border transition-colors hover:ring-slate-500 disabled:opacity-60"
            >
              <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 ring-1 ring-inset ring-emerald-500/40">
                Découvrir cette carte Wikipédia
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-100">
                  {minting === suggestion.title ? 'Minting…' : suggestion.title}
                </span>
                {suggestion.description ? (
                  <span className="block truncate text-xs text-slate-500">
                    {suggestion.description}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
