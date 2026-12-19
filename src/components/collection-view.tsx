'use client';

/**
 * components/collection-view.tsx
 * ---------------------------------------------------------------------------
 * The signed-in player's inventory, read from `GET /api/collection`.
 *
 * ## Why this is a client component
 *
 * The inventory is behind a session cookie and changes on every purchase, so
 * there is nothing for a crawler to index and nothing useful to prerender. A
 * client fetch also means buying a pack and then navigating here shows the new
 * cards without a manual refresh.
 *
 * The trade-off is losing the previous server-rendered, no-JavaScript form.
 * That is an acceptable loss for an authenticated screen.
 *
 * ## Filtering is done by the server
 *
 * The endpoint already implements rarity, text search and favourites-only, so
 * the filters here are sent as query parameters rather than reimplemented in
 * the browser. That keeps one source of truth for the query, and means the
 * collection stays correct if it grows past what the client would hold. Search
 * is debounced so typing does not fire a request per keystroke.
 */

import { useTagColors } from './tag-color-provider';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  BookMarked,
  Brush,
  Check,
  ChevronDown,
  ListChecks,
  Loader2,
  LogIn,
  Search,
  Sparkles,
  Star,
  StarOff,
  Tag,
  Trash2,
  X,
} from 'lucide-react';

import {
  getCollection,
  errorMessage,
  ApiError,
  manageCollection,
  previewCommonDiscard,
  discardCommonCards,
  type CommonDiscardPreview,
  setFavorite,
  type CollectionCard,
  type CollectionResponse,
} from '@/lib/api-client';
import { type RarityTier } from '@/lib/scoring';
import { RarityFilters } from './rarity-filters';
import { stripTagHashes, TAG_MAX_LENGTH } from '@/lib/tags';
import { tagColor } from '@/lib/tag-colors';
import { formatCount, formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';
import { WikicoinIcon } from './wikicoin-icon';
import { CardDetailsModal } from './cards/card-details-modal';
import { TradeUpPanel } from './trade-up-panel';
import { EmptyState } from './empty-state';
import { CollectionOrganizer } from './collection-organizer';
import { groupCopies } from '@/lib/collection-groups';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import {
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  useCardGridSize,
} from './card-grid-size';

const PAGE_LIMIT = 50;
/** Most copies one bulk request accepts (`/api/collection/manage`). */
const BULK_LIMIT = 500;
/** Tag-filter value for copies with no tag. */
const UNTAGGED = '__UNTAGGED__';

type CollectionSort = 'rarity' | 'name' | 'date-added';

/** Sort choices, shown as one segmented control instead of a dropdown. */
const SORT_OPTIONS: ReadonlyArray<{ value: CollectionSort; label: string }> = [
  { value: 'rarity', label: 'Rarity' },
  { value: 'name', label: 'Name' },
  { value: 'date-added', label: 'Newest' },
];

export function CollectionView() {
  const { data: session, status } = useSession();
  const { colors: tagColors } = useTagColors();
  const { setCoins } = usePlayer();

  const [search, setSearch] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [sessionExpired, setSessionExpired] = useState(false);
  const debouncedSearch = useDebouncedValue(search);
  // Inclusive-OR tier filter: an empty set means "all rarities".
  const [rarities, setRarities] = useState<Set<RarityTier>>(new Set());
  const [sortBy, setSortBy] = useState<CollectionSort>('rarity');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const cleanupRef = useRef<HTMLDivElement>(null);
  const [selectingAll, setSelectingAll] = useState(false);
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkTagMode, setBulkTagMode] = useState<'add' | 'remove' | null>(null);
  const [commonDiscard, setCommonDiscard] = useState<CommonDiscardPreview | null>(null);
  const commonDialogRef = useRef<HTMLDivElement>(null);
  const [commonBusy, setCommonBusy] = useState(false);
  const [confirmBulkDust, setConfirmBulkDust] = useState(false);
  // Copies seen on any page or picked by "Select all", so the bulk buttons can
  // count what they would change across pages.
  const seenCopies = useRef(new Map<string, CollectionCard>());
  // Inclusive-OR tag filter (UNTAGGED stands for copies with no tag).
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [collection, setCollection] = useState<string | null>(null);
  const [details, setDetails] = useState<CollectionCard | null>(null);
  const [gridSize, setGridSize] = useCardGridSize();

  const [data, setData] = useState<CollectionResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { notify } = useToast();

  const isSignedIn = Boolean(session?.user);

  // Guards against a slow earlier response overwriting a newer one.
  const requestId = useRef(0);

  const load = useCallback(
    async (nextOffset = 0) => {
      if (!isSignedIn) {
        setData(null);
        return;
      }

      const id = ++requestId.current;
      setIsLoading(true);
      setError(null);

      try {
        const payload = await getCollection({
          q: debouncedSearch,
          rarities: [...rarities],
          sort: sortBy,
          favoritesOnly,
          tags: tagFilter.filter((entry) => entry !== UNTAGGED),
          untagged: tagFilter.includes(UNTAGGED),
          stats: nextOffset === 0,
          category: collection,
          limit: PAGE_LIMIT,
          offset: nextOffset,
        });

        if (id !== requestId.current) return; // a newer request won

        // Each page replaces the grid; retain summary statistics on later pages.
        setData((current) => ({ ...payload, stats: payload.stats ?? current?.stats }));
        setPageIndex(Math.floor(nextOffset / PAGE_LIMIT));
        setSessionExpired(false);
        // Keep the navbar balance in step with what the server just reported.
        setCoins(payload.coins);
      } catch (cause) {
        if (id !== requestId.current) return;
        // A lapsed session is a normal state, not an error banner.
        if (cause instanceof ApiError && cause.status === 401) {
          setData(null);
          setSessionExpired(true);
          return;
        }
        setError(errorMessage(cause, 'Could not load your collection.'));
      } finally {
        if (id === requestId.current) setIsLoading(false);
      }
    },
    [debouncedSearch, isSignedIn, rarities, setCoins, tagFilter, collection, sortBy, favoritesOnly],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // The Clean up menu closes on an outside click or Escape, like other menus.
  useEffect(() => {
    if (!cleanupOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setCleanupOpen(false);
        return;
      }
      if (event.target instanceof Node && cleanupRef.current?.contains(event.target)) return;
      setCleanupOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [cleanupOpen]);

  // A selection can span pages, so only a new filter resets it.
  useEffect(() => {
    setSelectedIds(new Set());
  }, [debouncedSearch, rarities, tagFilter, collection, sortBy, favoritesOnly]);

  // Keep the tag filter valid: a retag can orphan the selected value.
  const userTags = [
    ...new Set([...(data?.userTags ?? []), ...(data?.stats?.tagOptions.map((t) => t.name) ?? [])]),
  ];
  useEffect(() => {
    setTagFilter((current) => {
      const kept = current.filter(
        (entry) =>
          entry === UNTAGGED ||
          userTags.includes(entry) ||
          Boolean(data?.stats?.tagOptions.some((t) => t.name === entry)),
      );
      return kept.length === current.length ? current : kept;
    });
    // Runs only when the tag list itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.userTags]);

  // Same orphan guard for the collection filter.
  const userCollections = data?.userCollections ?? [];
  useEffect(() => {
    if (collection !== null && !userCollections.includes(collection)) setCollection(null);
    // Runs only when the collection list itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.userCollections]);

  const hasFilters = Boolean(
    search || rarities.size > 0 || favoritesOnly || tagFilter.length > 0 || collection,
  );

  const clearFilters = useCallback(() => {
    setSearch('');
    setRarities(new Set());
    setSortBy('rarity');
    setFavoritesOnly(false);
    setTagFilter([]);
    setCollection(null);
  }, []);

  const toggleTag = useCallback((entry: string) => {
    setTagFilter((current) =>
      current.includes(entry) ? current.filter((item) => item !== entry) : [...current, entry],
    );
  }, []);

  const toggleRarity = useCallback((tier: RarityTier) => {
    setRarities((current) => {
      const next = new Set(current);
      if (next.has(tier)) next.delete(tier);
      else next.add(tier);
      return next;
    });
  }, []);

  /**
   * The grid star stands for the whole stack: it is filled only when every
   * copy shown is a favorite, and a tap protects (or releases) all of them.
   */
  async function toggleFavorite(copies: CollectionCard[]) {
    const next = !copies.every((copy) => copy.isFavorite);
    const ids = new Set(copies.map((copy) => copy.userCardId));
    // Optimistic: flip the stars now, reconcile on the next load.
    setData((current) =>
      current
        ? {
            ...current,
            cards: current.cards.map((entry) =>
              ids.has(entry.userCardId) && !(next && entry.inAuction)
                ? {
                    ...entry,
                    isFavorite: next,
                    lockReason: next
                      ? (entry.lockReason ?? 'Favorite')
                      : entry.lockReason === 'Favorite'
                        ? null
                        : entry.lockReason,
                  }
                : entry,
            ),
          }
        : current,
    );
    try {
      if (copies.length === 1) await setFavorite(copies[0]!.userCardId, next);
      else await manageCollection({ action: next ? 'favorite' : 'unfavorite', ids: [...ids] });
    } catch (cause) {
      const message = errorMessage(cause, 'Could not update this favorite.');
      setError(message);
      notify(message);
      void load();
    }
  }

  /** Select every copy matching the filters, up to one bulk request (500). */
  async function selectAllMatching() {
    if (selectingAll) return;
    setSelectingAll(true);
    try {
      const payload = await getCollection({
        q: debouncedSearch,
        rarities: [...rarities],
        sort: sortBy,
        favoritesOnly,
        tags: tagFilter.filter((entry) => entry !== UNTAGGED),
        untagged: tagFilter.includes(UNTAGGED),
        category: collection,
        limit: BULK_LIMIT,
        offset: 0,
      });
      for (const card of payload.cards) seenCopies.current.set(card.userCardId, card);
      setSelectedIds(new Set(payload.cards.map((card) => card.userCardId)));
    } catch (cause) {
      notify(errorMessage(cause, 'Could not select every matching card.'));
    } finally {
      setSelectingAll(false);
    }
  }

  function toggleStackSelection(stack: { copies: CollectionCard[] }) {
    const ids = stack.copies.map((copy) => copy.userCardId);
    setSelectedIds((current) => {
      const next = new Set(current);
      const remove = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (remove) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  async function applyBulkFavorite(isFavorite: boolean) {
    const selected = [...selectedIds];
    if (selected.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      await manageCollection({
        action: isFavorite ? 'favorite' : 'unfavorite',
        ids: selected,
      });
      notify(
        `${formatNumber(selected.length)} card${selected.length === 1 ? '' : 's'} ${isFavorite ? 'added to' : 'removed from'} favorites.`,
        'success',
      );
      setSelectedIds(new Set());
      void load();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not update the selected cards.'));
      void load();
    } finally {
      setBulkBusy(false);
    }
  }

  async function applyBulkTag(value: string, mode: 'add' | 'remove') {
    const selected = [...selectedIds];
    const normalized = stripTagHashes(value.trim()).replace(/\s+/g, ' ');
    if (!normalized || selected.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const result = await manageCollection({
        action: mode === 'add' ? 'add-tag' : 'remove-tag',
        ids: selected,
        tag: normalized,
      });
      notify(
        `Updated ${result.updated} copies; skipped ${result.skipped} unchanged or full tag sets.`,
        'success',
      );
      setBulkTagMode(null);
      setSelectedIds(new Set());
      void load();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not update tags on every selected card.'));
      void load();
    } finally {
      setBulkBusy(false);
    }
  }

  async function reviewCommonDiscard() {
    if (commonBusy) return;
    setCommonBusy(true);
    try {
      setCommonDiscard(await previewCommonDiscard());
    } catch (cause) {
      notify(errorMessage(cause, 'Could not check eligible cards.'));
    } finally {
      setCommonBusy(false);
    }
  }
  async function confirmCommonDiscard() {
    if (!commonDiscard || commonBusy) return;
    setCommonBusy(true);
    try {
      const result = await discardCommonCards(commonDiscard);
      setCoins(result.coins);
      setSelectedIds(new Set());
      setCommonDiscard(null);
      setDetails(null);
      notify(
        `Discarded ${formatNumber(result.discarded)} card${result.discarded === 1 ? '' : 's'} for ${formatNumber(result.coinsCredited)} WikiCoin${result.coinsCredited === 1 ? '' : 's'}.`,
        'success',
      );
      void load();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not discard cards.'));
      setCommonDiscard(null);
      void load();
    } finally {
      setCommonBusy(false);
    }
  }

  useEffect(() => {
    if (!commonDiscard) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      previousFocus?.focus();
      document.body.style.overflow = previous;
    };
  }, [commonDiscard]);

  async function applyBulkDust() {
    const selected = [...selectedIds];
    if (selected.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const result = await manageCollection({
        action: 'discard',
        ids: selected,
      });
      setCoins(result.coins);
      notify(
        `Discarded ${result.updated} copies for ${result.coinsCredited} WikiCoins; skipped ${result.skipped} locked or unavailable copies.`,
        'success',
      );
      setSelectedIds(new Set());
      setConfirmBulkDust(false);
      void load();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not discard the selected cards.'));
      void load();
    } finally {
      setBulkBusy(false);
    }
  }

  const cards = data?.cards ?? [];
  for (const card of cards) seenCopies.current.set(card.userCardId, card);
  const selectedCopies = [...selectedIds].flatMap((id) => {
    const copy = seenCopies.current.get(id);
    return copy ? [copy] : [];
  });
  const toFavorite = selectedCopies.filter((copy) => !copy.isFavorite).length;
  const toUnfavorite = selectedCopies.filter((copy) => copy.isFavorite).length;
  const withTags = selectedCopies.filter((copy) => (copy.tags ?? []).length > 0).length;
  // Favorites and copies held by an auction, trade or battle are skipped (1 WikiCoin each).
  const discardable = selectedCopies.filter(
    (copy) => !copy.isFavorite && !copy.inAuction && !copy.lockReason,
  ).length;
  const ownedCount = data?.totalCount ?? 0;
  // A player who owns nothing yet sees only the empty state and its
  // "Open your free packs" button, not tools for cards they do not have.
  const ownsNothing = data !== null && ownedCount === 0 && !hasFilters && !isLoading;
  const filteredCount = data?.filteredCount ?? ownedCount;
  // Duplicate copies stack per card + treatment; variants stay separate.
  // Computed inline over the loaded page(s): `cards` is a fresh array per
  // render, so memoising on it would never hit.
  const stacks = groupCopies(cards, {
    cardId: (card) => card.id,
    variant: (card) => card.variant,
    inAuction: (card) => card.inAuction,
  });
  const stackCopies = stacks.reduce((sum, stack) => sum + stack.copies.length, 0);

  // ------------------------------------------------------------- signed out
  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center gap-2" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="text-sm text-slate-500">Checking your session…</span>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <BookMarked className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to see your collection</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
            Your cards are saved to your account.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/login?callbackUrl=/collection" className="btn-primary">
            <LogIn className="h-4 w-4" aria-hidden />
            Sign in
          </Link>
          <Link href="/register" className="btn-ghost">
            Create an account
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-sm:space-y-4">
      {/* ------------------------------------------------------------ Summary */}
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-x-4 gap-y-2',
          ownsNothing && 'hidden',
        )}
      >
        {/* Phones skip this line: the statistics panel below gives the same count. */}
        <p
          className={cn('text-sm text-ink-muted', data?.stats && ownedCount > 0 && 'max-sm:hidden')}
        >
          {data === null ? (
            'Loading your collection…'
          ) : ownedCount > 0 ? (
            <>
              <span className="font-mono tabular-nums text-ink">{formatNumber(ownedCount)}</span>{' '}
              card{ownedCount === 1 ? '' : 's'} collected
            </>
          ) : (
            'Nothing collected yet'
          )}
        </p>

        <div className="flex items-center gap-2 text-sm max-sm:w-full">
          <div className="relative" ref={cleanupRef}>
            <button
              type="button"
              onClick={() => setCleanupOpen((open) => !open)}
              aria-expanded={cleanupOpen}
              aria-haspopup="menu"
              className="btn-ghost min-h-9 whitespace-nowrap px-2.5 text-xs sm:text-sm"
            >
              <Brush className="h-4 w-4" aria-hidden />
              Clean up
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            </button>
            {cleanupOpen ? (
              // Opens to the right of its button, so it never runs off a phone screen.
              <div
                role="menu"
                aria-label="Clean up"
                className="absolute left-0 top-full z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] space-y-1 rounded-xl border border-surface-border bg-surface-raised p-1.5 shadow-xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCleanupOpen(false);
                    document
                      .getElementById('trade-up')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm text-ink-body hover:bg-surface-sunken"
                >
                  Trade up duplicates…
                  <span className="block text-xs text-ink-muted">
                    Turn extra copies into rarer cards.
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={commonBusy || bulkBusy || ownedCount === 0}
                  onClick={() => {
                    setCleanupOpen(false);
                    void reviewCommonDiscard();
                  }}
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm text-red-700 hover:bg-red-500/10 disabled:opacity-50 dark:text-red-300"
                >
                  {commonBusy ? 'Checking cards…' : 'Discard non-favorite Commons…'}
                  <span className="block text-xs text-ink-muted">
                    1 WikiCoin each. You review the count first.
                  </span>
                </button>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => {
              setMultiSelect((active) => !active);
              setSelectedIds(new Set());
            }}
            aria-pressed={multiSelect}
            className={cn(
              'btn-ghost min-h-9 whitespace-nowrap px-2.5 text-xs sm:text-sm',
              multiSelect && 'border-emerald-400/40 text-emerald-700 dark:text-emerald-300',
            )}
          >
            {multiSelect ? (
              <X className="h-4 w-4" aria-hidden />
            ) : (
              <ListChecks className="h-4 w-4" aria-hidden />
            )}
            {multiSelect ? 'Exit selection' : 'Select multiple'}
          </button>
          {/* Card size stays in reach beside the actions, outside the filters. */}
          <div className="ml-auto sm:ml-1">
            <CardGridSizeControl size={gridSize} onChange={setGridSize} />
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------ Filters */}
      {/* Three short lines: search, then tags and sort side by side, then rarities. */}
      <div className={cn('panel space-y-2.5 p-4 max-sm:p-3', ownsNothing && 'hidden')}>
        <div className="min-w-0">
          <label
            htmlFor="collection-search"
            className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-muted max-sm:sr-only"
          >
            Search
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              aria-hidden
            />
            <input
              id="collection-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search card names or summaries…"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <FilterMenu
            label="Tags"
            summary={
              tagFilter.length === 0
                ? 'All tags'
                : tagFilter.length === 1
                  ? tagFilter[0] === UNTAGGED
                    ? 'Untagged'
                    : `#${stripTagHashes(tagFilter[0]!)}`
                  : `${tagFilter.length} tags`
            }
            active={tagFilter.length > 0}
            align="left"
          >
            <div role="group" aria-label="Tag filter" className="space-y-0.5">
              <TagFilterOption
                label="Untagged"
                checked={tagFilter.includes(UNTAGGED)}
                onToggle={() => toggleTag(UNTAGGED)}
              />
              {userTags.map((entry) => {
                const count = data?.stats?.tagOptions.find(
                  (option) => option.name.toLocaleLowerCase() === entry.toLocaleLowerCase(),
                )?.cardCount;
                return (
                  <TagFilterOption
                    key={entry}
                    label={`#${stripTagHashes(entry)}`}
                    count={count}
                    color={tagColor(entry, tagColors)}
                    checked={tagFilter.includes(entry)}
                    onToggle={() => toggleTag(entry)}
                  />
                );
              })}
              {userTags.length > 1 ? (
                <p className="px-2 pt-1.5 text-[11px] text-ink-muted">
                  Cards with any ticked tag show, those with the most first.
                </p>
              ) : null}
            </div>
          </FilterMenu>
          <FilterMenu
            label="Sort"
            summary={SORT_OPTIONS.find((option) => option.value === sortBy)?.label ?? 'Rarity'}
            align="right"
          >
            {(close) => (
              <div role="radiogroup" aria-label="Sort" className="space-y-0.5">
                {SORT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={sortBy === option.value}
                    onClick={() => {
                      setSortBy(option.value);
                      close();
                    }}
                    className={cn(
                      'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm',
                      sortBy === option.value
                        ? 'bg-surface-sunken font-semibold text-ink'
                        : 'text-ink-body hover:bg-surface-sunken',
                    )}
                  >
                    {option.label}
                    {sortBy === option.value ? <Check className="h-4 w-4" aria-hidden /> : null}
                  </button>
                ))}
              </div>
            )}
          </FilterMenu>
        </div>

        {/* Favorites and rarities: one line that scrolls sideways on phones. */}
        <div className="-mx-3 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] sm:mx-0 sm:overflow-visible sm:px-0">
          <div className="flex w-max items-center gap-2 sm:w-auto sm:flex-wrap">
            <button
              type="button"
              onClick={() => setFavoritesOnly((only) => !only)}
              aria-pressed={favoritesOnly}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                favoritesOnly
                  ? 'bg-amber-400/15 text-amber-700 ring-amber-400/60 dark:text-amber-300'
                  : 'text-ink-secondary ring-surface-border hover:text-ink',
              )}
            >
              <Star
                className="h-3.5 w-3.5"
                aria-hidden
                fill={favoritesOnly ? 'currentColor' : 'none'}
              />
              Favorites only
            </button>
            <RarityFilters
              className="flex shrink-0 gap-2 whitespace-nowrap sm:flex-wrap"
              selected={rarities}
              onToggle={toggleRarity}
              onClear={() => setRarities(new Set())}
            />
          </div>
        </div>

        {userCollections.length > 0 || hasFilters ? (
          <div className="flex items-center gap-2">
            {userCollections.length > 0 ? (
              <select
                id="collection-collection"
                aria-label="Category"
                value={collection ?? ''}
                onChange={(event) => setCollection(event.target.value || null)}
                className="min-w-0 max-w-full flex-1 rounded-lg border border-surface-border bg-surface-sunken px-2.5 py-1.5 text-xs text-ink-body focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 sm:max-w-[16rem] sm:flex-none"
              >
                <option value="">All categories</option>
                {userCollections.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </select>
            ) : null}
            {hasFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="ml-auto inline-flex shrink-0 items-center gap-1 px-1 py-1 text-xs font-medium text-ink-secondary hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                Reset filters
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      {sessionExpired ? (
        <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">
          Your session expired.{' '}
          <Link href="/login?callbackUrl=/collection">Sign in again to view your collection.</Link>
        </p>
      ) : null}
      {ownsNothing ? null : (
        <CollectionOrganizer stats={data?.stats} onChanged={() => void load()} />
      )}
      {/* --------------------------------------------------------------- Grid */}
      {isLoading && cards.length === 0 ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">Loading your collection</span>
        </div>
      ) : cards.length > 0 ? (
        <>
          <ul
            className={cn(
              cardGridClassName(gridSize, 'transition-opacity'),
              // Dim rather than unmount while refetching, so the grid does not
              // collapse and reflow on every keystroke.
              isLoading && 'opacity-60',
            )}
          >
            {stacks.map((stack) => {
              const card = stack.representative;
              const stackFavorite = stack.copies.every((copy) => copy.isFavorite);
              const stackSelected =
                multiSelect && stack.copies.every((copy) => selectedIds.has(copy.userCardId));
              return (
                <li key={stack.key} className="relative">
                  {/* A favorite already shows a filled star; only real holds get a label. */}
                  {card.lockReason && card.lockReason !== 'Favorite' ? (
                    <p className="mb-1 text-xs text-amber-700 dark:text-amber-300">
                      Locked · {card.lockReason}
                    </p>
                  ) : null}
                  {/* A chosen card gets a colored frame on top of its tick. */}
                  <div
                    className={cn(
                      'rounded-2xl transition-shadow',
                      stackSelected &&
                        'ring-[3px] ring-emerald-400 ring-offset-2 ring-offset-transparent',
                    )}
                  >
                    <WikiCard
                      card={card}
                      tags={card.tags ?? []}
                      tagColors={tagColors}
                      onSelect={() =>
                        multiSelect ? toggleStackSelection(stack) : setDetails(card)
                      }
                      size={cardContentSize(gridSize)}
                      gridDensity={gridSize}
                      action={
                        multiSelect ? (
                          <button
                            type="button"
                            onClick={() => toggleStackSelection(stack)}
                            aria-pressed={stack.copies.every((copy) =>
                              selectedIds.has(copy.userCardId),
                            )}
                            aria-label={`${stack.copies.every((copy) => selectedIds.has(copy.userCardId)) ? 'Deselect' : 'Select'} ${card.displayTitle}`}
                            className={cn(
                              'rounded-md border p-1 shadow-sm backdrop-blur-sm',
                              stack.copies.every((copy) => selectedIds.has(copy.userCardId))
                                ? 'border-emerald-300 bg-emerald-400 text-emerald-950'
                                : 'border-white/60 bg-black/50 text-white',
                            )}
                          >
                            {stack.copies.every((copy) => selectedIds.has(copy.userCardId)) ? (
                              <Check className="h-4 w-4" aria-hidden />
                            ) : (
                              <span className="block h-4 w-4" />
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void toggleFavorite(stack.copies)}
                            aria-pressed={stackFavorite}
                            aria-label={
                              stackFavorite
                                ? `Unfavorite ${card.displayTitle}`
                                : `Favorite ${card.displayTitle}`
                            }
                            title={
                              stack.copies.length > 1
                                ? stackFavorite
                                  ? `Remove favorite from all ${stack.copies.length} copies`
                                  : `Mark all ${stack.copies.length} copies as favorite`
                                : stackFavorite
                                  ? 'Remove favorite'
                                  : 'Mark as favorite'
                            }
                            className="rounded-md bg-white/70 p-1 shadow-sm backdrop-blur-sm transition-colors hover:text-amber-500"
                          >
                            <Star
                              className={cn(
                                'h-4 w-4',
                                stackFavorite ? 'text-amber-500' : 'text-slate-900/30',
                              )}
                              aria-hidden
                              fill={stackFavorite ? 'currentColor' : 'none'}
                            />
                          </button>
                        )
                      }
                    />
                  </div>
                  {(card.ownedCopyCount ?? stack.copies.length) > 1 ? (
                    <span
                      aria-label={`${card.ownedCopyCount ?? stack.copies.length} copies`}
                      title={`${card.ownedCopyCount ?? stack.copies.length} copies in your collection`}
                      className="absolute bottom-14 right-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white ring-1 ring-white/30"
                    >
                      +{(card.ownedCopyCount ?? stack.copies.length) - 1}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <p className="text-center text-xs text-slate-500">
            Showing {formatNumber(stacks.length)} stack{stacks.length === 1 ? '' : 's'} (
            {formatNumber(stackCopies)} {stackCopies === 1 ? 'copy' : 'copies'}) of{' '}
            {formatNumber(ownedCount)} collected.
          </p>
          <nav aria-label="Collection pages" className="flex items-center justify-center gap-3">
            <button
              className="btn-ghost"
              disabled={isLoading || pageIndex === 0}
              onClick={() => void load((pageIndex - 1) * PAGE_LIMIT)}
            >
              Previous
            </button>
            <span className="text-sm text-ink-muted">
              Page {pageIndex + 1} / {Math.max(1, Math.ceil(filteredCount / PAGE_LIMIT))}
            </span>
            <button
              className="btn-ghost"
              disabled={isLoading || (pageIndex + 1) * PAGE_LIMIT >= filteredCount}
              onClick={() => void load((pageIndex + 1) * PAGE_LIMIT)}
            >
              Next
            </button>
          </nav>

          {/* Room under the last cards so the selection bar never hides them. */}
          {multiSelect ? <div aria-hidden className="h-52 sm:h-28" /> : null}
          {multiSelect ? (
            // Sits above the phone tab bar (hidden from xl up). Each action says
            // how many selected copies it would change, and greys out at zero.
            <div
              role="region"
              aria-label="Selection actions"
              className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-2xl rounded-2xl border border-white/10 bg-zinc-950/95 p-3 text-slate-100 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:left-1/2 sm:w-[min(42rem,calc(100vw-2rem))] sm:-translate-x-1/2 xl:bottom-4"
            >
              <p className="mb-2 flex items-center gap-2 text-sm text-slate-300">
                <strong className="font-mono text-base tabular-nums text-emerald-300">
                  {formatNumber(selectedIds.size)}
                </strong>
                card{selectedIds.size === 1 ? '' : 's'} selected
                {bulkBusy ? (
                  <Loader2
                    className="ml-auto h-4 w-4 shrink-0 animate-spin text-emerald-300"
                    aria-label="Updating cards"
                  />
                ) : null}
              </p>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap [&>button]:justify-center [&>button]:text-xs sm:[&>button]:text-sm">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() =>
                    setSelectedIds(
                      cards.every((c) => selectedIds.has(c.userCardId))
                        ? new Set()
                        : new Set([...selectedIds, ...cards.map((c) => c.userCardId)]),
                    )
                  }
                  disabled={cards.length === 0}
                >
                  <ListChecks className="h-4 w-4" aria-hidden />
                  {cards.every((c) => selectedIds.has(c.userCardId))
                    ? 'Deselect page'
                    : 'Select page'}
                </button>
                {filteredCount > cards.length && selectedIds.size < filteredCount ? (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => void selectAllMatching()}
                    disabled={selectingAll}
                  >
                    {selectingAll ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    {filteredCount > BULK_LIMIT
                      ? `Select first ${formatNumber(BULK_LIMIT)}`
                      : `Select all ${formatNumber(filteredCount)}`}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setBulkTagMode('add')}
                  disabled={selectedIds.size === 0 || bulkBusy}
                >
                  <Tag className="h-4 w-4" aria-hidden />
                  Add tag ({formatNumber(selectedIds.size)})
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setBulkTagMode('remove')}
                  disabled={withTags === 0 || bulkBusy}
                >
                  <Tag className="h-4 w-4" aria-hidden />
                  Remove tag ({formatNumber(withTags)})
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => void applyBulkFavorite(true)}
                  disabled={toFavorite === 0 || bulkBusy}
                >
                  <Star className="h-4 w-4" aria-hidden />
                  Favorite ({formatNumber(toFavorite)})
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => void applyBulkFavorite(false)}
                  disabled={toUnfavorite === 0 || bulkBusy}
                >
                  <StarOff className="h-4 w-4" aria-hidden />
                  Unfavorite ({formatNumber(toUnfavorite)})
                </button>
                <button
                  type="button"
                  className="col-span-2 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
                  onClick={() => setConfirmBulkDust(true)}
                  disabled={discardable === 0 || bulkBusy}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                  Discard ({formatNumber(discardable)}) for +{formatNumber(discardable)}
                  <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <CollectionEmptyState
          hasFilters={hasFilters}
          onClear={clearFilters}
          ownedCount={ownedCount}
        />
      )}

      {bulkTagMode ? (
        <BulkTagModal
          mode={bulkTagMode}
          tags={[...userTags].sort((a, b) => a.localeCompare(b))}
          onClose={() => setBulkTagMode(null)}
          onSave={(value) => void applyBulkTag(value, bulkTagMode)}
          isSaving={bulkBusy}
        />
      ) : null}

      {commonDiscard ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="presentation"
          onClick={() => {
            if (!commonBusy) setCommonDiscard(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            ref={commonDialogRef}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !commonBusy) setCommonDiscard(null);
              if (event.key === 'Tab') {
                const buttons =
                  commonDialogRef.current?.querySelectorAll<HTMLButtonElement>(
                    'button:not(:disabled)',
                  );
                if (!buttons?.length) {
                  event.preventDefault();
                  return;
                }
                const first = buttons[0];
                const last = buttons[buttons.length - 1];
                if (event.shiftKey && document.activeElement === first) {
                  event.preventDefault();
                  last?.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                  event.preventDefault();
                  first?.focus();
                }
              }
            }}
            aria-labelledby="discard-common-title"
            aria-describedby="discard-common-description"
            className="panel w-full max-w-md space-y-4 p-5"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="discard-common-title" className="text-lg font-semibold text-ink">
              Discard non-favorite Common cards?
            </h2>
            <p id="discard-common-description" className="text-sm leading-6 text-ink-secondary">
              {commonDiscard.count > 0 ? (
                <>
                  Permanently discard {formatNumber(commonDiscard.count)} Common card{' '}
                  {commonDiscard.count === 1 ? 'copy' : 'copies'} from your entire collection for{' '}
                  {formatNumber(commonDiscard.coinsCredited)}{' '}
                  {commonDiscard.coinsCredited === 1 ? 'WikiCoin' : 'WikiCoins'} (1 per card). This
                  includes duplicates and special variants, regardless of your current filters.
                </>
              ) : (
                'You have no eligible Common cards to discard.'
              )}
            </p>
            <p className="text-sm leading-6 text-ink-muted">
              Favorites and cards in auctions, pending trades, or active battles are kept. Cards in
              ready battle lobbies are also kept.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                className="btn-ghost"
                disabled={commonBusy}
                onClick={() => setCommonDiscard(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={commonBusy || commonDiscard.count === 0}
                onClick={() => void confirmCommonDiscard()}
              >
                {commonBusy ? 'Discarding…' : 'Discard cards'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmBulkDust ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setConfirmBulkDust(false)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Discard selected cards"
            className="panel w-full max-w-md space-y-4 p-5"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-ink">Discard selected cards?</h2>
              <button
                type="button"
                onClick={() => setConfirmBulkDust(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-raised hover:text-ink-body"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <p className="text-sm leading-6 text-ink-muted">
              This permanently removes {formatNumber(discardable)} card{' '}
              {discardable === 1 ? 'copy' : 'copies'} and gives you{' '}
              <strong className="text-ink">
                {formatNumber(discardable)} WikiCoin{discardable === 1 ? '' : 's'}
              </strong>
              .
              {selectedIds.size > discardable
                ? ` ${formatNumber(selectedIds.size - discardable)} selected ${selectedIds.size - discardable === 1 ? 'copy is' : 'copies are'} kept: favorites and cards held by an auction, trade or battle.`
                : ''}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setConfirmBulkDust(false)}
                disabled={bulkBusy}
              >
                Keep cards
              </button>
              <button
                type="button"
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => void applyBulkDust()}
                disabled={bulkBusy}
              >
                {bulkBusy ? 'Discarding…' : 'Discard cards'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* A brand-new player has nothing to trade up yet. */}
      {data !== null && ownedCount === 0 ? null : (
        <div id="trade-up" className="scroll-mt-4">
          <TradeUpPanel onCrafted={() => void load()} />
        </div>
      )}

      {details ? (
        <CardDetailsModal
          card={details}
          owner={{
            userCardId: details.userCardId,
            inAuction: details.inAuction,
            isFavorite: details.isFavorite,
            tags: details.tags,
            lockReason: details.lockReason,
          }}
          isPro={data?.isPro ?? false}
          notify={notify}
          onClose={() => setDetails(null)}
          onChanged={() => void load()}
        />
      ) : null}
    </div>
  );
}

function CollectionEmptyState({
  hasFilters,
  onClear,
  ownedCount,
}: {
  hasFilters: boolean;
  onClear: () => void;
  ownedCount: number;
}) {
  // With no filters and a non-zero total the grid would not be empty, so this
  // branch is only reachable when the filters exclude everything.
  if (hasFilters) {
    return (
      <EmptyState
        title="Nothing matches those filters"
        description={
          ownedCount > 0
            ? `You have ${formatCount(ownedCount, 'card')}, but none match. Try a different search term or widen the rarity filter.`
            : 'Try a different search term or widen the rarity filter.'
        }
        action={
          <button type="button" onClick={onClear} className="btn-ghost mt-1">
            <X className="h-4 w-4" aria-hidden />
            Clear filters
          </button>
        }
      />
    );
  }

  return (
    <EmptyState
      icon={<BookMarked className="h-9 w-9 text-slate-600" aria-hidden />}
      title="Your collection is empty"
      description="Open a pack to start your collection. Every card is a real Wikipedia article, and free boosters refill over time."
      action={
        <Link href="/pack" className="btn-primary mt-1">
          <Sparkles className="h-4 w-4" aria-hidden />
          Open your free packs
        </Link>
      }
    />
  );
}

function BulkTagModal({
  mode,
  tags,
  onClose,
  onSave,
  isSaving,
}: {
  mode: 'add' | 'remove';
  tags: string[];
  onClose: () => void;
  onSave: (tag: string) => void;
  isSaving: boolean;
}) {
  const [value, setValue] = useState(tags[0] ?? '');
  const ready = value.trim().length > 0 && (mode === 'add' || tags.includes(value));
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'add' ? 'Add tag to selected cards' : 'Remove tag from selected cards'}
        className="panel w-full max-w-md space-y-4 p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-ink">
            {mode === 'add' ? 'Add a tag to selected cards' : 'Remove a tag from selected cards'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-raised hover:text-ink-body"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) onSave(value);
          }}
          className="space-y-3"
        >
          {mode === 'add' ? (
            <input
              autoFocus
              value={value}
              onChange={(event) => setValue(event.target.value)}
              maxLength={TAG_MAX_LENGTH}
              placeholder="Enter a tag"
              aria-label="Tag name"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          ) : (
            <select
              autoFocus
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-label="Tag to remove"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            >
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  {stripTagHashes(tag)}
                </option>
              ))}
            </select>
          )}
          {mode === 'remove' && tags.length === 0 ? (
            <p className="text-xs text-slate-500">The selected cards have no tags to remove.</p>
          ) : null}
          <button type="submit" className="btn-primary w-full" disabled={!ready || isSaving}>
            {isSaving
              ? 'Saving…'
              : mode === 'add'
                ? 'Add tag to selected cards'
                : 'Remove tag from selected cards'}
          </button>
        </form>
      </div>
    </div>
  );
}

/** A tag in the Tags menu: a row with a tick box, so several can be on at once. */
function TagFilterOption({
  label,
  count,
  color,
  checked,
  onToggle,
}: {
  label: string;
  count?: number;
  color?: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={count === undefined ? label : `${label} (${count})`}
      onClick={onToggle}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-surface-sunken',
        checked ? 'text-ink' : 'text-ink-body',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
          checked ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-400',
        )}
      >
        {checked ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
      </span>
      {color ? (
        <span
          aria-hidden
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
      ) : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count === undefined ? null : (
        <span className="font-mono text-xs tabular-nums text-ink-muted">{count}</span>
      )}
    </button>
  );
}

/**
 * A filter button that opens a small menu under it. It closes on an outside
 * tap or Escape, and never runs off the side of a phone screen.
 */
function FilterMenu({
  label,
  summary,
  active = false,
  align,
  children,
}: {
  label: string;
  summary: string;
  active?: boolean;
  align: 'left' | 'right';
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setOpen(false);
        return;
      }
      if (event.target instanceof Node && ref.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div className="relative min-w-0" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`${label}: ${summary}`}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-lg border bg-surface-sunken px-3 py-2 text-sm transition-colors',
          active
            ? 'border-emerald-500/60 text-ink'
            : 'border-surface-border text-ink-body hover:text-ink',
        )}
      >
        <span className="min-w-0 truncate">{summary}</span>
        <ChevronDown
          className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open ? (
        <div
          className={cn(
            'absolute top-full z-30 mt-1 max-h-72 w-64 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-surface-border bg-surface-raised p-1.5 shadow-xl',
            align === 'left' ? 'left-0' : 'right-0',
          )}
        >
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      ) : null}
    </div>
  );
}
