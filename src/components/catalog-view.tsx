'use client';

/**
 * components/catalog-view.tsx
 * ---------------------------------------------------------------------------
 * The global encyclopedia: every discoverable card, filterable by rarity
 * and permissive text search. Public - no session needed.
 *
 * Cards here are catalogue entries, not owned copies: no favourites, no
 * actions, just the dex. A signed-in player sees an "Owned" tag on the
 * articles they already have and can hide them.
 */

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { ArrowUpDown, BookOpen, Loader2, Search, Sparkles } from 'lucide-react';

import {
  discoverCard,
  errorMessage,
  getCatalogue,
  getCatalogueSourceStats,
  toDisplayCard,
  type PurchasedCard,
  type CatalogueSourceStats,
  type WikipediaSuggestionView,
} from '@/lib/api-client';
import { useFirstFew } from '@/lib/first-few';
import { cardNeighbours } from '@/lib/card-neighbours';
import type { DisplayCard } from '@/lib/card-types';
import { type RarityTier } from '@/lib/scoring';
import { MAX_CATALOGUE_OFFSET } from '@/lib/catalogue-search';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { WikiCard } from './wiki-card';
import { SelectMenu } from './select-menu';
import { CardDetailsModal } from './cards/card-details-modal';
import { usePlayer } from './player-provider';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import {
  CatalogFilterBar,
  CatalogFiltersToggle,
  CatalogOwnedBadge,
  CatalogStatistics,
} from './catalog-filters';
import { useOwnedTitles } from './use-owned-titles';
import { useCatalogAddress } from './use-catalog-address';
import { useCatalogUrlSync } from './use-catalog-url-sync';
import {
  type CatalogSort,
  DEFAULT_CATALOG_STATE,
  type CatalogUrlState,
} from '@/lib/catalog-url-state';
import { withNextPage } from '@/lib/next-page';
import { IndexedCatalogView } from './indexed-catalog-view';
import { useEarlyTyping } from './use-early-typing';
import { useKeptPlace } from './use-kept-place';
import {
  WishlistBulkTools,
  WishlistSelectCheck,
  WishlistSelectionBar,
  useWishlistBulkRemove,
} from './wishlist-bulk-remove';
import {
  CardGridLoading,
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  useCardGridSize,
} from './card-grid-size';

const PAGE_LIMIT = 60;

/** What Back brings back (see `useKeptPlace`). */
interface KeptCatalog {
  filters: CatalogUrlState;
  cards: PurchasedCard[];
  countByRarity: Record<string, number>;
  totalCount: number;
  totalCapped: boolean;
  suggestions: WikipediaSuggestionView[];
  sourceIndex: CatalogueSourceStats['index'];
}

export function CatalogView({
  initialQuery = '',
  initialState,
}: {
  initialQuery?: string;
  /** Filters read from the address (`/catalog?rarity=…`). */
  initialState?: CatalogUrlState;
} = {}) {
  const { kept, keep } = useKeptPlace<KeptCatalog>('catalog');
  // The wishlist changes elsewhere, so it is always read again.
  const keptRows = kept && !kept.filters.wishlist && kept.cards.length > 0 ? kept : null;
  const start = kept?.filters ?? initialState ?? { ...DEFAULT_CATALOG_STATE, q: initialQuery };
  const { isPro } = usePlayer();
  const { data: session, status } = useSession();
  const requestId = useRef(0);
  const [details, setDetails] = useState<DisplayCard | null>(null);
  const [cards, setCards] = useState<PurchasedCard[]>(keptRows?.cards ?? []);
  const [countByRarity, setCountByRarity] = useState<Record<string, number>>(
    keptRows?.countByRarity ?? {},
  );
  const [totalCount, setTotalCount] = useState(keptRows?.totalCount ?? 0);
  const [totalCapped, setTotalCapped] = useState(keptRows?.totalCapped ?? false);
  const [sourceIndex, setSourceIndex] = useState<CatalogueSourceStats['index']>(kept?.sourceIndex);
  const [suggestions, setSuggestions] = useState<WikipediaSuggestionView[]>(
    keptRows?.suggestions ?? [],
  );
  const [discovering, setDiscovering] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(!keptRows);
  const [error, setError] = useState<string | null>(null);

  // `/catalog?q=` (site search, guild wishlist links) opens on that card.
  const [search, setSearch] = useState(start.q);
  const searchBox = useRef<HTMLDivElement>(null);
  useEarlyTyping(searchBox, { q: setSearch });
  const debouncedSearch = useDebouncedValue(search);
  const [rarities, setRarities] = useState<Set<RarityTier>>(() => new Set(start.rarities));
  const [sort, setSort] = useState<CatalogSort>(start.sort);
  // Taken off the wishlist from the open card popup.
  const [unwished, setUnwished] = useState<ReadonlySet<string>>(new Set());
  const [wishlistOnly, setWishlistOnly] = useState(start.wishlist);
  const [hideOwned, setHideOwned] = useState(start.hideOwned);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [gridSize, setGridSize] = useCardGridSize();
  const signedIn = Boolean(session?.user);
  const titles = useMemo(() => cards.map((card) => card.wikiTitle), [cards]);
  const owned = useOwnedTitles(titles, signedIn);
  const filters = {
    q: debouncedSearch,
    rarities: [...rarities],
    sort,
    wishlist: wishlistOnly,
    hideOwned,
  };
  useCatalogAddress({
    filters,
    onFilters: (next) => {
      setSearch(next.q);
      setRarities(new Set(next.rarities));
      setSort(next.sort);
      setWishlistOnly(next.wishlist);
      setHideOwned(next.hideOwned);
    },
    onCard: (card) => {
      setUnwished(new Set());
      setDetails(card);
    },
    onError: setError,
  });
  useCatalogUrlSync(
    filters,
    // The indexed browse below has its own filters and writes the address itself.
    !sourceIndex?.browseReady,
  );
  const visibleCards = hideOwned ? cards.filter((card) => !owned.has(card.wikiTitle)) : cards;
  const drawnCards = useFirstFew(visibleCards);

  useEffect(() => {
    let cancelled = false;
    void getCatalogueSourceStats()
      .then(({ index }) => {
        if (!cancelled) {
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

  // On its own, so the session arriving reloads the list only when it filters by it.
  const wishedOnly = wishlistOnly && signedIn;
  const canMatch = debouncedSearch.trim() !== '';
  const load = useCallback(
    async (nextOffset: number, append: boolean) => {
      const id = ++requestId.current;
      setError(null);
      setIsLoading(true);
      try {
        const result = await getCatalogue({
          q: debouncedSearch,
          rarities: [...rarities],
          sort: canMatch || sort !== 'best' ? sort : 'rarity',
          wishlistOnly: wishedOnly,
          limit: PAGE_LIMIT,
          offset: nextOffset,
        });
        if (id !== requestId.current) return;
        // Drawing 60 cards at once held up the letters being typed on slow phones.
        startTransition(() => {
          setCards((prev) =>
            append ? withNextPage(prev, result.cards, (card) => card.id) : result.cards,
          );
          setCountByRarity(result.countByRarity);
          setTotalCount(result.totalCount);
          setTotalCapped(Boolean(result.totalCountCapped));
          // Live Wikipedia titles only ride the first page: deeper pages are
          // catalogue territory, not discovery territory.
          setSuggestions(append ? [] : (result.suggestions ?? []));
        });
      } catch (cause) {
        if (id !== requestId.current) return;
        setError(errorMessage(cause, 'Could not load the catalog.'));
      } finally {
        // With the cards, or an empty list would show for a moment.
        if (id === requestId.current) startTransition(() => setIsLoading(false));
      }
    },
    [debouncedSearch, rarities, sort, wishedOnly, canMatch],
  );
  // Fetching a card from Wikipedia takes seconds: the search may have changed by the time it ends.
  const latestLoad = useRef(load);
  latestLoad.current = load;

  const rowsAreKept = useRef(Boolean(keptRows));
  useEffect(() => {
    if (rowsAreKept.current) rowsAreKept.current = false;
    else void load(0, false);
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  const visibleTitles = useMemo(() => visibleCards.map((card) => card.wikiTitle), [visibleCards]);
  const bulkFilters = useMemo(
    () => ({ q: debouncedSearch, rarities: [...rarities] }),
    [debouncedSearch, rarities],
  );
  useEffect(() => {
    keep({
      filters,
      // Rows still being fetched may belong to the filters before.
      cards: isLoading ? [] : cards,
      countByRarity,
      totalCount,
      totalCapped,
      suggestions,
      sourceIndex,
    });
  });
  const reload = useCallback(() => void load(0, false), [load]);
  const bulk = useWishlistBulkRemove({
    active: wishlistOnly && signedIn,
    visibleTitles,
    // With owned cards hidden, "Select all" stays with what is on screen.
    totalCount: hideOwned ? visibleTitles.length : totalCount,
    filters: bulkFilters,
    onChanged: reload,
  });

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
      await latestLoad.current(0, false);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not open that card. Try again in a moment.'));
    } finally {
      setDiscovering(null);
    }
  }

  if (sourceIndex?.browseReady)
    return <IndexedCatalogView initialState={{ ...start, q: search }} startCard={details} />;

  return (
    <div className={cn('space-y-6', bulk.selecting && 'pb-24')}>
      {error && cards.length === 0 ? null : (
        <CatalogStatistics
          counts={countByRarity}
          total={totalCount}
          capped={totalCapped}
          busy={isLoading}
        />
      )}

      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div ref={searchBox} className="relative min-w-0 flex-1 basis-48 max-sm:basis-full">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <input
              type="search"
              name="q"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search title or summary…"
              aria-label="Search the catalog"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <SelectMenu<CatalogSort>
            label="Sort catalog"
            value={canMatch || sort !== 'best' ? sort : 'rarity'}
            onChange={(value) => setSort(value === 'rarity' && !canMatch ? 'best' : value)}
            icon={ArrowUpDown}
            className="max-sm:flex-1 sm:shrink-0"
            options={[
              ...(canMatch ? ([{ value: 'best', label: 'Best match' }] as const) : []),
              { value: 'rarity', label: 'Rarity' },
              { value: 'name-asc', label: 'Name: A–Z' },
              { value: 'name-desc', label: 'Name: Z–A' },
              { value: 'atk-desc', label: 'Attack: highest first' },
              { value: 'atk-asc', label: 'Attack: lowest first' },
              { value: 'def-desc', label: 'Defense: highest first' },
              { value: 'def-asc', label: 'Defense: lowest first' },
            ]}
          />
          <CatalogFiltersToggle
            open={filtersOpen}
            active={rarities.size + (wishlistOnly ? 1 : 0) + (hideOwned ? 1 : 0)}
            onToggle={() => setFiltersOpen((value) => !value)}
          />
        </div>
        <div
          id="catalog-filter-row"
          className={cn(
            'flex-wrap items-center justify-between gap-3 max-lg:justify-start max-sm:gap-x-1.5 max-sm:gap-y-2',
            filtersOpen ? 'flex' : 'hidden sm:flex',
          )}
        >
          <CatalogFilterBar
            wishlistOnly={wishlistOnly}
            canWishlist={status !== 'unauthenticated'}
            onWishlist={() => setWishlistOnly((value) => !value)}
            hideOwned={hideOwned}
            onHideOwned={signedIn ? () => setHideOwned((value) => !value) : undefined}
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
          <div className="ml-auto">
            <CardGridSizeControl size={gridSize} onChange={setGridSize} />
          </div>
        </div>
      </div>

      <WishlistBulkTools bulk={bulk} />

      {error && cards.length > 0 ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      {isLoading && cards.length === 0 ? (
        <CardGridLoading size={gridSize} label="Loading catalog" />
      ) : cards.length > 0 ? (
        <>
          <ul
            className={cn(
              cardGridClassName(gridSize, 'transition-opacity'),
              isLoading && 'opacity-60',
            )}
          >
            {drawnCards.map((card) => (
              <li key={card.id}>
                <WikiCard
                  card={toDisplayCard(card)}
                  onSelect={(display) =>
                    bulk.selecting ? bulk.toggle(card.wikiTitle) : setDetails(display)
                  }
                  selectLabel={
                    bulk.selecting ? `Toggle ${card.wikiTitle} in the selection` : undefined
                  }
                  className={cn(
                    bulk.selecting &&
                      bulk.selected.has(card.wikiTitle) &&
                      'rounded-xl ring-2 ring-emerald-400',
                  )}
                  action={
                    bulk.selecting ? (
                      <WishlistSelectCheck title={card.wikiTitle} bulk={bulk} />
                    ) : owned.has(card.wikiTitle) ? (
                      <CatalogOwnedBadge />
                    ) : undefined
                  }
                  size={cardContentSize(gridSize)}
                  gridDensity={gridSize}
                />
              </li>
            ))}
          </ul>
          <p className="text-center text-xs text-ink-muted">
            Showing {formatNumber(visibleCards.length)} of {formatNumber(totalCount)}
            {totalCapped ? '+' : ''} matching {totalCount === 1 ? 'card' : 'cards'}
            {hideOwned && visibleCards.length < cards.length
              ? ` (${formatNumber(cards.length - visibleCards.length)} owned hidden)`
              : ''}
            .
          </p>
          {cards.length <= MAX_CATALOGUE_OFFSET && (totalCapped || cards.length < totalCount) ? (
            <div className="text-center">
              <button
                type="button"
                onClick={() => void load(cards.length, true)}
                disabled={isLoading}
                className="btn-ghost"
              >
                {isLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                {totalCapped
                  ? 'Show more'
                  : `Show more (${formatNumber(totalCount - cards.length)} remaining)`}
              </button>
            </div>
          ) : null}
          <DiscoveryList
            suggestions={suggestions}
            discovering={discovering}
            onDiscover={(title) => void discover(title)}
          />
        </>
      ) : error ? (
        <LoadError message={error} onRetry={() => load(0, false)} />
      ) : suggestions.length > 0 ? (
        <>
          <EmptyState
            icon={<BookOpen className="h-9 w-9 text-ink-muted" aria-hidden />}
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
          icon={<BookOpen className="h-9 w-9 text-ink-muted" aria-hidden />}
          title="No matching cards"
          description="Try a different search term or widen the rarity filter."
        />
      )}

      <WishlistSelectionBar bulk={bulk} />

      {details ? (
        <CardDetailsModal
          card={details}
          owner={null}
          isPro={isPro}
          onClose={() => {
            setDetails(null);
            // Only the cards taken off the wishlist leave the list, so the
            // player keeps their place.
            if (wishlistOnly && unwished.size) {
              setCards((current) => current.filter((card) => !unwished.has(card.wikiTitle)));
              setTotalCount((count) => Math.max(0, count - unwished.size));
            }
            setUnwished(new Set());
          }}
          onChanged={() => void load(0, false)}
          neighbours={cardNeighbours(
            visibleCards,
            (card) => card.id === details.id,
            (card) => setDetails(toDisplayCard(card)),
          )}
          onWishlistChange={(wished) =>
            setUnwished((titles) => {
              const next = new Set(titles);
              if (wished) next.delete(details.wikiTitle);
              else next.add(details.wikiTitle);
              return next;
            })
          }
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
      <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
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
                <span className="block truncate text-sm font-medium text-ink-body">
                  {suggestion.title}
                </span>
                {suggestion.description ? (
                  <span className="block truncate text-xs text-ink-muted">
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
