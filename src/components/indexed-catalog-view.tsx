'use client';

import { wikipediaArticleUrl } from '@/lib/card-details';
import { useFirstFew } from '@/lib/first-few';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { ArrowUpDown, BookOpen, Loader2, Search } from 'lucide-react';
import { cardNeighbours } from '@/lib/card-neighbours';
import type { DisplayCard } from '@/lib/card-types';
import type {
  IndexedCatalogueArticle,
  IndexedCataloguePage,
  IndexedCatalogueSort,
} from '@/lib/catalogue-browse';
import {
  ApiError,
  discoverCard,
  errorMessage,
  getCatalogue,
  request,
  toDisplayCard,
} from '@/lib/api-client';
import { RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { RARITY_TEXT } from '@/lib/rarity-styles';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import Link from 'next/link';
import { WikiCard } from './wiki-card';
import { SelectMenu } from './select-menu';
import {
  CatalogFilterBar,
  CatalogFiltersToggle,
  CatalogOwnedBadge,
  CatalogStatistics,
} from './catalog-filters';
import { useOwnedTitles } from './use-owned-titles';
import { useEarlyTyping } from './use-early-typing';
import { useCatalogAddress } from './use-catalog-address';
import { useCatalogUrlSync } from './use-catalog-url-sync';
import {
  catalogIndexPath,
  catalogIndexSort,
  catalogSort,
  DEFAULT_CATALOG_STATE,
  type CatalogUrlState,
} from '@/lib/catalog-url-state';
import { CardDetailsModal } from './cards/card-details-modal';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { ModalShell } from './modal-shell';
import { useKeptPlace } from './use-kept-place';
import {
  WishlistBulkTools,
  WishlistSelectCheck,
  WishlistSelectionBar,
  useWishlistBulkRemove,
  type WishlistBulkRemove,
} from './wishlist-bulk-remove';
import {
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  CardGridLoading,
  useCardGridSize,
  type CardGridSize,
} from './card-grid-size';

function indexedCard(article: IndexedCatalogueArticle): DisplayCard {
  if (article.card) return toDisplayCard(article.card);
  return {
    id: `source:${article.pageId}`,
    indexedOnly: true,
    wikiTitle: article.wikiTitle,
    displayTitle: article.wikiTitle,
    rarity: article.rarity,
    rarityLabel: RARITY_LABELS[article.rarity],
    raritySlug: RARITY_SLUGS[article.rarity],
    atk: article.atk,
    def: 0,
    power: article.atk,
    pageviews: article.pageviews,
    snippet: article.preview?.snippet ?? '',
    imageUrl: article.preview?.imageUrl ?? null,
    isSensitive: article.preview?.isSensitive ?? false,
    categories: [],
    pageUrl: wikipediaArticleUrl(article.wikiTitle),
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

/**
 * One card of the list. Memoized, or each letter typed in the search box draws
 * the hundreds of cards already loaded again and the letters lag on a phone.
 */
const ArticleTile = memo(function ArticleTile({
  article,
  gridSize,
  owned,
  opening,
  bulk,
  onOpen,
}: {
  article: IndexedCatalogueArticle;
  gridSize: CardGridSize;
  owned: boolean;
  opening: boolean;
  /** Set only while the player is selecting cards. */
  bulk: WishlistBulkRemove | null;
  onOpen: (article: IndexedCatalogueArticle) => void;
}) {
  return (
    <li className="relative">
      <WikiCard
        card={indexedCard(article)}
        onSelect={() => (bulk ? bulk.toggle(article.wikiTitle) : onOpen(article))}
        selectLabel={bulk ? `Toggle ${article.wikiTitle} in the selection` : undefined}
        className={cn(
          bulk?.selected.has(article.wikiTitle) && 'rounded-xl ring-2 ring-emerald-400',
        )}
        action={
          bulk ? (
            <WishlistSelectCheck title={article.wikiTitle} bulk={bulk} />
          ) : owned ? (
            <CatalogOwnedBadge />
          ) : undefined
        }
        size={cardContentSize(gridSize)}
        gridDensity={gridSize}
      />
      {/* On the card itself: a line at the top is out of sight once scrolled. */}
      {opening ? (
        <p
          role="status"
          aria-label="Loading card details"
          className="absolute inset-0 grid place-items-center rounded-2xl bg-black/50 text-white"
        >
          <Loader2 aria-hidden className="h-8 w-8 animate-spin" />
        </p>
      ) : null}
    </li>
  );
});

/** What Back brings back (see `useKeptPlace`). */
interface KeptIndex {
  filters: CatalogUrlState;
  page: IndexedCataloguePage | null;
  articles: IndexedCatalogueArticle[];
}

export function IndexedCatalogView({
  initialQuery = '',
  initialState,
  startCard = null,
}: {
  initialQuery?: string;
  /** Filters read from the address (`/catalog?rarity=…`). */
  initialState?: CatalogUrlState;
  /** The card already open when this view takes over from the small catalogue. */
  startCard?: DisplayCard | null;
} = {}) {
  const { kept, keep } = useKeptPlace<KeptIndex>('catalog-index');
  // The wishlist changes elsewhere, so it is always read again.
  const keptRows = kept && !kept.filters.wishlist && kept.articles.length > 0 ? kept : null;
  const start = kept?.filters ?? initialState ?? { ...DEFAULT_CATALOG_STATE, q: initialQuery };
  const { data: session, status } = useSession();
  const { isPro } = usePlayer();
  const { notify } = useToast();
  // `/catalog?q=` (site search, guild wishlist links) opens on that card.
  const [search, setSearch] = useState(start.q);
  const searchBox = useRef<HTMLLabelElement>(null);
  useEarlyTyping(searchBox, { q: setSearch });
  // Taken off the wishlist from the open card popup.
  const [unwished, setUnwished] = useState<ReadonlySet<string>>(new Set());
  const [wishlistOnly, setWishlistOnly] = useState(start.wishlist);
  const [hideOwned, setHideOwned] = useState(start.hideOwned);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const q = useDebouncedValue(search);
  // The indexed browse has no DEF order; a shared DEF link falls back to the default.
  const [sort, setSort] = useState<IndexedCatalogueSort>(catalogSort(start.sort));
  const [rarities, setRarities] = useState<Set<RarityTier>>(() => new Set(start.rarities));
  const [selected, setSelected] = useState<DisplayCard | null>(startCard);
  const filters = { q, rarities: [...rarities], sort, wishlist: wishlistOnly, hideOwned };
  useCatalogAddress({
    filters,
    onFilters: (next) => {
      setSearch(next.q);
      setRarities(new Set(next.rarities));
      setSort(catalogSort(next.sort));
      setWishlistOnly(next.wishlist);
      setHideOwned(next.hideOwned);
    },
    onCard: (card) => {
      setUnwished(new Set());
      setSelected(card);
    },
    onError: notify,
  });
  useCatalogUrlSync(filters);
  const [page, setPage] = useState<IndexedCataloguePage | null>(keptRows?.page ?? null);
  const [articles, setArticles] = useState<IndexedCatalogueArticle[]>(keptRows?.articles ?? []);
  // Busy from the first paint: otherwise "No matching articles" flashes before the first page lands.
  const [busy, setBusy] = useState(!keptRows);
  const [error, setError] = useState<string | null>(null);
  // Wishlist filter: wished articles that are not playable cards yet.
  const [unplayable, setUnplayable] = useState(0);
  const [guest, setGuest] = useState<DisplayCard | null>(null);
  const [gridSize, setGridSize] = useCardGridSize();
  const [opening, setOpening] = useState<number | null>(null);
  const requestId = useRef(0);
  const openingId = useRef(0);
  const needsSignIn = wishlistOnly && status === 'unauthenticated';
  const canMatch = q.trim() !== '';
  const effectiveSort =
    wishlistOnly && canMatch && sort === 'best'
      ? 'best'
      : catalogIndexSort(sort, wishlistOnly ? '' : q);
  const load = useCallback(
    async (cursor: string | null = null) => {
      const id = ++requestId.current;
      setBusy(true);
      setError(null);
      try {
        let result: IndexedCataloguePage;
        if (wishlistOnly) {
          const offset = cursor ? Number(cursor) : 0;
          const saved = await getCatalogue({
            q,
            sort: effectiveSort,
            rarities: [...rarities],
            wishlistOnly: true,
            limit: 60,
            offset,
          });
          if (!offset && id === requestId.current) setUnplayable(saved.wishlistUnplayable ?? 0);
          result = {
            snapshotId: 'wishlist',
            totalCount: saved.totalCount,
            countByRarity: saved.countByRarity as IndexedCataloguePage['countByRarity'],
            articles: saved.cards.map((card, index) => ({
              pageId: offset + index + 1,
              wikiTitle: card.wikiTitle,
              rarity: card.rarity,
              atk: card.atk,
              pageviews: card.pageviews,
              card,
            })),
            nextCursor:
              offset + saved.cards.length < saved.totalCount
                ? String(offset + saved.cards.length)
                : null,
          };
        } else {
          result = await request(
            catalogIndexPath({ q, sort: effectiveSort, rarities: [...rarities] }, cursor),
          );
        }
        if (id !== requestId.current) return;
        setPage(result);
        setArticles((previous) => (cursor ? [...previous, ...result.articles] : result.articles));
      } catch (cause) {
        if (id === requestId.current) setError(errorMessage(cause, 'Could not load the catalog.'));
      } finally {
        if (id === requestId.current) setBusy(false);
      }
    },
    [q, effectiveSort, rarities, wishlistOnly],
  );
  const rowsAreKept = useRef(Boolean(keptRows));
  useEffect(() => {
    if (rowsAreKept.current) rowsAreKept.current = false;
    else {
      setArticles([]);
      setPage(null);
      void load();
    }
    return () => {
      requestId.current += 1;
    };
  }, [load]);
  useEffect(
    () => () => {
      openingId.current += 1;
    },
    [],
  );
  useEffect(() => {
    keep({
      filters,
      page,
      // Rows still being fetched may belong to the filters before.
      articles: busy ? [] : articles,
    });
  });
  const signedIn = Boolean(session?.user);
  const titles = useMemo(() => articles.map((article) => article.wikiTitle), [articles]);
  const owned = useOwnedTitles(titles, signedIn);
  // Owned copies are a sliver of millions of articles, so filtering the loaded
  // pages in the browser keeps the indexed browse untouched.
  const visibleArticles = hideOwned
    ? articles.filter((article) => !owned.has(article.wikiTitle))
    : articles;
  const drawnArticles = useFirstFew(visibleArticles);
  const visibleTitles = useMemo(
    () => visibleArticles.map((article) => article.wikiTitle),
    [visibleArticles],
  );
  const bulkFilters = useMemo(() => ({ q, rarities: [...rarities] }), [q, rarities]);
  const reload = useCallback(() => void load(), [load]);
  const bulk = useWishlistBulkRemove({
    active: wishlistOnly && signedIn,
    visibleTitles,
    // With owned cards hidden, "Select all" stays with what is on screen.
    totalCount: hideOwned ? visibleTitles.length : (page?.totalCount ?? 0),
    filters: bulkFilters,
    onChanged: reload,
    userId: session?.user?.id ?? null,
  });
  async function open(article: IndexedCatalogueArticle) {
    if (opening !== null) return;
    if (article.card) {
      setSelected(toDisplayCard(article.card));
      return;
    }
    if (status === 'unauthenticated') {
      setGuest(indexedCard(article));
      return;
    }
    const id = ++openingId.current;
    setOpening(article.pageId);
    try {
      const result = await discoverCard(article.wikiTitle);
      if (id !== openingId.current) return;
      setSelected(toDisplayCard(result.card));
      setArticles((rows) =>
        rows.map((row) => (row.pageId === article.pageId ? { ...row, card: result.card } : row)),
      );
    } catch (cause) {
      if (id !== openingId.current) return;
      // A visitor who tapped before the page knew whether they are signed in.
      if (cause instanceof ApiError && cause.status === 401) setGuest(indexedCard(article));
      else notify(errorMessage(cause, 'Could not load this card.'));
    } finally {
      if (id === openingId.current) setOpening(null);
    }
  }
  const latestOpen = useRef(open);
  useEffect(() => {
    latestOpen.current = open;
  });
  const openTile = useCallback(
    (article: IndexedCatalogueArticle) => void latestOpen.current(article),
    [],
  );
  return (
    <div className={cn('space-y-6', bulk.selecting && 'pb-24')}>
      {/* Not loaded is not "0 cards found". */}
      {error && !page ? null : (
        <CatalogStatistics
          counts={page?.countByRarity ?? {}}
          total={page?.totalCount ?? 0}
          capped={page?.totalCountCapped}
          busy={busy || !page}
        />
      )}
      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap gap-3">
          <label ref={searchBox} className="relative min-w-0 flex-1 basis-48 max-sm:basis-full">
            <Search aria-hidden className="absolute left-3 top-3 h-4 w-4 text-ink-muted" />
            <input
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-9 pr-3 text-ink"
              type="search"
              name="q"
              aria-label="Search article titles"
              placeholder={wishlistOnly ? 'Search your wishlist…' : 'Search article titles…'}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <SelectMenu<IndexedCatalogueSort>
            label="Sort full catalog"
            value={effectiveSort}
            // Without a search, by rarity is the default: the next search is by best match again.
            onChange={(value) => setSort(value === 'rarity' && !canMatch ? 'best' : value)}
            icon={ArrowUpDown}
            className="max-sm:flex-1 sm:shrink-0"
            options={[
              ...(canMatch ? ([{ value: 'best', label: 'Best match' }] as const) : []),
              { value: 'rarity', label: 'Rarity' },
              { value: 'name-asc', label: 'Name: A–Z' },
              { value: 'name-desc', label: 'Name: Z–A' },
              ...(!canMatch || wishlistOnly
                ? ([
                    { value: 'atk-desc', label: 'Attack: highest first' },
                    { value: 'atk-asc', label: 'Attack: lowest first' },
                  ] as const)
                : []),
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
              setRarities((previous) => {
                const next = new Set(previous);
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
      {wishlistOnly && signedIn && unplayable > 0 && !q.trim() && rarities.size === 0 ? (
        <p role="note" className="panel p-4 text-sm text-ink-secondary">
          {unplayable === 1
            ? "1 more article on your wishlist isn't a playable card yet."
            : `${formatNumber(unplayable)} more articles on your wishlist aren't playable cards yet.`}{' '}
          <Link
            href="/collection/wishlist"
            className="font-medium text-blue-600 hover:underline dark:text-blue-300"
          >
            See your whole wishlist
          </Link>
        </p>
      ) : null}
      {needsSignIn ? (
        <EmptyState
          icon={<BookOpen className="h-9 w-9 text-ink-muted" aria-hidden />}
          title="Sign in to see your wishlist"
          action={
            <Link href="/login?callbackUrl=%2Fcatalog%3Fwishlist%3D1" className="btn-primary">
              Sign in
            </Link>
          }
        />
      ) : error && !articles.length ? (
        <LoadError message={error} onRetry={() => load()} />
      ) : null}
      {busy && !articles.length && !needsSignIn ? (
        <CardGridLoading size={gridSize} label="Loading catalog" />
      ) : null}
      {!busy && !articles.length && !error && !needsSignIn ? (
        <EmptyState
          icon={<BookOpen className="h-9 w-9 text-ink-muted" aria-hidden />}
          title={
            wishlistOnly && !q.trim() && !rarities.size && !unplayable
              ? 'Your wishlist is empty'
              : 'No matching articles'
          }
          description={
            wishlistOnly && !q.trim() && !rarities.size
              ? undefined
              : 'Try a different title or rarity.'
          }
        />
      ) : null}
      <ul className={cardGridClassName(gridSize)}>
        {drawnArticles.map((article) => (
          <ArticleTile
            key={article.card?.id ?? article.pageId}
            article={article}
            gridSize={gridSize}
            owned={owned.has(article.wikiTitle)}
            opening={opening === article.pageId}
            bulk={bulk.selecting ? bulk : null}
            onOpen={openTile}
          />
        ))}
      </ul>
      {page && page.totalCount > 0 ? (
        <p className="text-center text-sm text-ink-muted">
          Showing {formatNumber(visibleArticles.length)} of {formatNumber(page.totalCount)}
          {page.totalCountCapped ? '+' : ''} {page.totalCount === 1 ? 'article' : 'articles'}
          {hideOwned && visibleArticles.length < articles.length
            ? ` (${formatNumber(articles.length - visibleArticles.length)} owned hidden)`
            : ''}
          .
        </p>
      ) : null}
      {/* Down here, where "Show more" was tapped: above the cards nobody would see it. */}
      {error && articles.length ? (
        <p role="alert" className="text-center text-sm text-red-700 dark:text-red-200">
          {error}
        </p>
      ) : null}
      {page?.nextCursor ? (
        <div className="text-center">
          <button className="btn-ghost" disabled={busy} onClick={() => void load(page.nextCursor)}>
            {busy ? 'Loading…' : 'Show more'}
          </button>
        </div>
      ) : null}
      <WishlistSelectionBar bulk={bulk} />
      {selected ? (
        <CardDetailsModal
          card={selected}
          owner={null}
          isPro={isPro}
          onClose={() => {
            setSelected(null);
            // Only the cards taken off the wishlist leave the list, so the
            // player keeps their place.
            if (wishlistOnly && unwished.size) {
              setArticles((current) => current.filter((entry) => !unwished.has(entry.wikiTitle)));
              setPage((current) =>
                current
                  ? {
                      ...current,
                      totalCount: Math.max(0, current.totalCount - unwished.size),
                      // The wishlist cursor is an offset: that many cards fewer before it.
                      nextCursor:
                        current.nextCursor && String(Number(current.nextCursor) - unwished.size),
                    }
                  : current,
              );
            }
            setUnwished(new Set());
          }}
          onChanged={() => void load()}
          // Articles without a card yet are left out: opening one asks Wikipedia for it.
          neighbours={cardNeighbours(
            visibleArticles.flatMap((article) => (article.card ? [article.card] : [])),
            (card) => card.id === selected.id,
            (card) => setSelected(toDisplayCard(card)),
          )}
          onWishlistChange={(wished) =>
            setUnwished((titles) => {
              const next = new Set(titles);
              if (wished) next.delete(selected.wikiTitle);
              else next.add(selected.wikiTitle);
              return next;
            })
          }
        />
      ) : null}
      {guest ? (
        <ModalShell title={guest.displayTitle} onClose={() => setGuest(null)}>
          <div className="space-y-4 p-5">
            <p className={RARITY_TEXT[guest.rarity]}>{guest.rarityLabel}</p>
            <p className="text-sm text-ink-muted">
              Sign in to load the full card and add it to your wishlist.
            </p>
            <div className="flex flex-wrap gap-3">
              <a
                className="btn-primary"
                href={`/login?callbackUrl=${encodeURIComponent(
                  `/catalog?${new URLSearchParams({ q: guest.wikiTitle })}`,
                )}`}
              >
                Sign in
              </a>
              <a
                className="btn-ghost text-ink-accent"
                href={guest.pageUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                View article on Wikipedia →
              </a>
            </div>
          </div>
        </ModalShell>
      ) : null}
    </div>
  );
}
