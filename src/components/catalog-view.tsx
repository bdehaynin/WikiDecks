'use client';

/**
 * components/catalog-view.tsx
 * ---------------------------------------------------------------------------
 * The global encyclopedia: every discoverable card, filterable by rarity
 * and permissive text search. Public - no session needed.
 *
 * Cards here are catalogue entries, not owned copies: no favourites, no
 * actions, just the dex.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { BookOpen, Heart, Loader2, Search, Sparkles } from 'lucide-react';

import {
  discoverCard,
  errorMessage,
  getCatalogue,
  getCatalogueSourceStats,
  toDisplayCard,
  type PurchasedCard,
  type CatalogueSort,
  type CatalogueSourceStats,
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
import { EmptyState } from './empty-state';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { RarityFilters } from './rarity-filters';
import { IndexedCatalogView } from './indexed-catalog-view';

const PAGE_LIMIT = 60;

export function CatalogView() {
  const { isPro } = usePlayer();
  const { data: session } = useSession();
  const requestId = useRef(0);
  const [details, setDetails] = useState<DisplayCard | null>(null);
  const [cards, setCards] = useState<PurchasedCard[]>([]);
  const [countByRarity, setCountByRarity] = useState<Record<string, number>>({});
  const [totalCount, setTotalCount] = useState(0);
  const [catalogueCount, setCatalogueCount] = useState(0);
  const [sourceArticleCount, setSourceArticleCount] = useState<number | null>(null);
  const [sourceIndex, setSourceIndex] = useState<CatalogueSourceStats['index']>();
  const [suggestions, setSuggestions] = useState<WikipediaSuggestionView[]>([]);
  const [discovering, setDiscovering] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [rarities, setRarities] = useState<Set<RarityTier>>(new Set());
  const [sort, setSort] = useState<CatalogueSort>('rarity');
  const [wishlistOnly, setWishlistOnly] = useState(false);
  const [createdOnly, setCreatedOnly] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getCatalogueSourceStats()
      .then(({ articleCount, index }) => {
        if (!cancelled) {
          setSourceArticleCount(articleCount);
          setSourceIndex(index);
        }
      })
      .catch(() => {
        // Source statistics are optional; catalog browsing remains available.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(
    async (nextOffset: number, append: boolean) => {
      const id = ++requestId.current;
      setError(null);
      setIsLoading(true);
      try {
        const result = await getCatalogue({
          q: debouncedSearch,
          rarities: [...rarities],
          sort,
          wishlistOnly: wishlistOnly && Boolean(session?.user?.id),
          limit: PAGE_LIMIT,
          offset: nextOffset,
        });
        if (id !== requestId.current) return;
        setCatalogueCount(
          result.catalogueCount ??
            Object.values(result.countByRarity).reduce((sum, count) => sum + count, 0),
        );
        setCards((prev) => (append ? [...prev, ...result.cards] : result.cards));
        setCountByRarity(result.countByRarity);
        setTotalCount(result.totalCount);
        // Live Wikipedia titles only ride the first page: deeper pages are
        // catalogue territory, not discovery territory.
        setSuggestions(append ? [] : (result.suggestions ?? []));
      } catch (cause) {
        if (id !== requestId.current) return;
        setError(errorMessage(cause, 'Could not load the catalog.'));
      } finally {
        if (id === requestId.current) setIsLoading(false);
      }
    },
    [debouncedSearch, rarities, sort, wishlistOnly, session?.user?.id],
  );

  useEffect(() => {
    void load(0, false);
    return () => {
      requestId.current += 1;
    };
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

  if (sourceIndex?.browseReady && !createdOnly)
    return (
      <IndexedCatalogView
        onWishlist={() => {
          setWishlistOnly(true);
          setCreatedOnly(true);
        }}
      />
    );

  return (
    <div className="space-y-6">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
        {sourceIndex?.browseReady ? (
          <button
            className="btn-ghost"
            onClick={() => {
              setWishlistOnly(false);
              setCreatedOnly(false);
            }}
          >
            Browse all indexed articles
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => setWishlistOnly((value) => !value)}
          disabled={!session?.user}
          aria-pressed={wishlistOnly}
          aria-label="Show wishlist only"
          title={
            session?.user ? 'Show cards on your wishlist' : 'Sign in to filter your wishlist'
          }
          className={cn(
            'btn-ghost',
            wishlistOnly && 'border-rose-400/50 bg-rose-400/10 text-rose-300',
          )}
        >
          <Heart className="h-4 w-4" aria-hidden fill={wishlistOnly ? 'currentColor' : 'none'} />{' '}
          Wishlist
        </button>
      </div>
      <section className="panel p-4" aria-label="Catalog statistics">
        {sourceArticleCount !== null || sourceIndex ? (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-surface-border pb-4">
            <div>
              <p className="font-mono text-3xl font-bold tabular-nums tracking-tight text-white sm:text-4xl">
                {formatNumber(sourceArticleCount ?? sourceIndex!.eligibleArticles)}
              </p>
              <p className="mt-1 text-sm text-slate-300">
                {sourceArticleCount !== null
                  ? 'English Wikipedia articles to explore'
                  : 'Eligible Wikipedia articles indexed'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {sourceIndex
                  ? `${formatNumber(sourceIndex.eligibleArticles)} eligible articles indexed by rarity.`
                  : 'Discover articles to add new cards to the catalog.'}
              </p>
            </div>
            <a
              href="https://en.wikipedia.org/wiki/Special:Statistics"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-emerald-400 transition-colors hover:text-emerald-300"
            >
              Wikipedia statistics <span aria-hidden>↗</span>
            </a>
          </div>
        ) : null}
        <dl className="flex flex-wrap gap-x-5 gap-y-2">
          {RARITY_TIERS.map((tier) => (
            <div key={tier} className="flex items-baseline gap-1.5">
              <dt className={cn('text-xs font-medium', RARITY_TEXT[tier])}>
                {RARITY_LABELS[tier]}
              </dt>
              <dd className="font-mono text-sm font-bold tabular-nums text-white">
                {formatNumber(sourceIndex?.countByRarity[tier] ?? countByRarity[tier] ?? 0)}
              </dd>
            </div>
          ))}
          <div className="flex items-baseline gap-1.5">
            <dt className="text-xs font-medium text-slate-400">Cards in catalog</dt>
            <dd className="font-mono text-sm font-bold tabular-nums text-white">
              {formatNumber(catalogueCount)}
            </dd>
          </div>
        </dl>
        {sourceIndex ? (
          <p className="mt-3 text-xs text-slate-500">
            Source rarity counts use human pageviews from {sourceIndex.windowStart} to{' '}
            {sourceIndex.windowEnd}. Cards are created as articles are discovered.
          </p>
        ) : null}
      </section>

      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-0 flex-1 basis-48">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              aria-hidden
            />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search title or summary…"
              aria-label="Search the catalog"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as CatalogueSort)}
            aria-label="Sort catalog"
            className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100"
          >
            <option value="rarity">Rarity</option>
            <option value="name-asc">Name: A–Z</option>
            <option value="name-desc">Name: Z–A</option>
            <option value="atk-desc">Attack: highest first</option>
            <option value="atk-asc">Attack: lowest first</option>
            <option value="def-desc">Defense: highest first</option>
            <option value="def-asc">Defense: lowest first</option>
          </select>
        </div>
        <RarityFilters
          selected={rarities}
          onClear={() => setRarities(new Set())}
          onToggle={(tier) =>
            setRarities((prev) => {
              const next = new Set(prev);
              if (next.has(tier)) next.delete(tier);
              else next.add(tier);
              return next;
            })
          }
        />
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
          <span className="sr-only">Loading catalog</span>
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
                {/* Static grid faces: clickable via onSelect, but no hover
                    lift - it shimmers against the animated borders. */}
                <WikiCard card={toDisplayCard(card)} onSelect={setDetails} interactive={false} />
              </li>
            ))}
          </ul>
          <p className="text-center text-xs text-slate-500">
            Showing {formatNumber(cards.length)} of {formatNumber(totalCount)} matching cards.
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
          <EmptyState
            icon={<BookOpen className="h-9 w-9 text-slate-600" aria-hidden />}
            title="No matching cards"
            description="Try another search or change your filters."
          />
          <DiscoveryList
            suggestions={suggestions}
            discovering={discovering}
            onDiscover={(title) => void discover(title)}
          />
        </>
      ) : (
        <EmptyState
          icon={<BookOpen className="h-9 w-9 text-slate-600" aria-hidden />}
          title="No matching cards"
          description="Try a different search term or widen the rarity filter."
        />
      )}

      {details ? (
        <CardDetailsModal
          card={details}
          owner={null}
          isPro={isPro}
          onClose={() => setDetails(null)}
          onChanged={() => void load(0, false)}
        />
      ) : null}
    </div>
  );
}

/**
 * Live Wikipedia titles beyond the stored catalogue. Each row carries the
 * discover badge: minting persists the card (upsert - repeats converge)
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
        Discover cards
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
                {busy ? 'Adding card…' : 'Discover this Wikipedia card'}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
