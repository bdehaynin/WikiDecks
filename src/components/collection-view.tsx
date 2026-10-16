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
import { tagColorStyle } from '@/lib/tag-colors';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  BookMarked,
  Check,
  ListChecks,
  Loader2,
  LogIn,
  Pencil,
  Search,
  Star,
  Tag,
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
  setCardTags,
  setFavorite,
  type CollectionCard,
  type CollectionResponse,
} from '@/lib/api-client';
import { type RarityTier } from '@/lib/scoring';
import { RarityFilters } from './rarity-filters';
import { MAX_TAGS_PER_CARD, stripTagHashes, TAG_MAX_LENGTH } from '@/lib/tags';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';
import { CardDetailsModal } from './cards/card-details-modal';
import { TradeUpPanel } from './trade-up-panel';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import { CollectionOrganizer } from './collection-organizer';
import { groupCopies } from '@/lib/collection-groups';
import { useDebouncedValue } from '@/lib/use-debounced-value';

const PAGE_LIMIT = 50;
type CardGridSize = 'small' | 'medium' | 'large';
const CARD_GRID_CLASSES: Record<CardGridSize, string> = {
  small: 'grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8',
  medium: 'grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6',
  large: 'grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
};

export function CollectionView() {
  const { data: session, status } = useSession();
  const { colors: tagColors } = useTagColors();
  const { coins, setCoins } = usePlayer();
  const [cardSize, setCardSize] = useState<CardGridSize>('large');
  const gridPreferenceKey = session?.user?.id
    ? `wikidecks:collection-card-size:${session.user.id}`
    : null;

  useEffect(() => {
    let saved: string | null = null;
    try {
      if (gridPreferenceKey) saved = window.localStorage.getItem(gridPreferenceKey);
    } catch {
      // Storage may be unavailable in private browsing.
    }
    setCardSize(saved === 'small' || saved === 'medium' ? saved : 'large');
  }, [gridPreferenceKey]);

  function changeCardSize(size: CardGridSize) {
    setCardSize(size);
    try {
      if (gridPreferenceKey) window.localStorage.setItem(gridPreferenceKey, size);
    } catch {
      // Changing the view still works when preferences cannot be saved.
    }
  }

  const [search, setSearch] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [sessionExpired, setSessionExpired] = useState(false);
  const debouncedSearch = useDebouncedValue(search);
  // Inclusive-OR tier filter: an empty set means "all rarities".
  const [rarities, setRarities] = useState<Set<RarityTier>>(new Set());
  const [sortBy, setSortBy] = useState<'rarity' | 'name' | 'favorites' | 'date-added'>('rarity');
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkTagMode, setBulkTagMode] = useState<'add' | 'remove' | null>(null);
  const [commonDiscard, setCommonDiscard] = useState<CommonDiscardPreview | null>(null);
  const commonDialogRef = useRef<HTMLDivElement>(null);
  const [commonBusy, setCommonBusy] = useState(false);
  const [confirmBulkDust, setConfirmBulkDust] = useState(false);
  const [tag, setTag] = useState<string | null>(null);
  const [collection, setCollection] = useState<string | null>(null);
  const [tagEditor, setTagEditor] = useState<CollectionCard | null>(null);
  const [details, setDetails] = useState<CollectionCard | null>(null);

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
      setSelectedIds(new Set());
      setIsLoading(true);
      setError(null);

      try {
        const payload = await getCollection({
          q: debouncedSearch,
          rarities: [...rarities],
          sort: sortBy,
          tag: tag === '__UNTAGGED__' ? null : tag,
          untagged: tag === '__UNTAGGED__',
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
    [debouncedSearch, isSignedIn, rarities, setCoins, tag, collection, sortBy],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the tag filter valid: a retag can orphan the selected value.
  const userTags = [
    ...new Set([...(data?.userTags ?? []), ...(data?.stats?.tagOptions.map((t) => t.name) ?? [])]),
  ];
  useEffect(() => {
    if (
      tag !== null &&
      tag !== '__UNTAGGED__' &&
      !userTags.includes(tag) &&
      !data?.stats?.tagOptions.some((t) => t.name === tag)
    )
      setTag(null);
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
    search || rarities.size > 0 || sortBy === 'favorites' || tag || collection,
  );

  const clearFilters = useCallback(() => {
    setSearch('');
    setRarities(new Set());
    setSortBy('rarity');
    setTag(null);
    setCollection(null);
  }, []);

  const toggleRarity = useCallback((tier: RarityTier) => {
    setRarities((current) => {
      const next = new Set(current);
      if (next.has(tier)) next.delete(tier);
      else next.add(tier);
      return next;
    });
  }, []);

  async function toggleFavorite(card: CollectionCard) {
    const next = !card.isFavorite;
    // Optimistic: flip the star now, reconcile on the next load.
    setData((current) =>
      current
        ? {
            ...current,
            cards: current.cards.map((entry) =>
              entry.userCardId === card.userCardId
                ? {
                    ...entry,
                    isFavorite: next,
                    lockReason: next
                      ? 'Favorite'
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
      await setFavorite(card.userCardId, next);
    } catch (cause) {
      const message = errorMessage(cause, 'Could not update this favorite.');
      setError(message);
      notify(message);
      void load();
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
    const selected = cards.filter((card) => selectedIds.has(card.userCardId));
    if (selected.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      await manageCollection({
        action: isFavorite ? 'favorite' : 'unfavorite',
        ids: selected.map((c) => c.userCardId),
      });
      notify(
        `${selected.length} card${selected.length === 1 ? '' : 's'} ${isFavorite ? 'added to' : 'removed from'} favorites.`,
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
    const selected = cards.filter((card) => selectedIds.has(card.userCardId));
    const normalized = stripTagHashes(value.trim()).replace(/\s+/g, ' ');
    if (!normalized || selected.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const result = await manageCollection({
        action: mode === 'add' ? 'add-tag' : 'remove-tag',
        ids: selected.map((c) => c.userCardId),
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
        `Discarded ${result.discarded} card${result.discarded === 1 ? '' : 's'} for ${result.coinsCredited} WikiCoin${result.coinsCredited === 1 ? '' : 's'}.`,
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
    const selected = cards.filter((card) => selectedIds.has(card.userCardId));
    if (selected.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const result = await manageCollection({
        action: 'discard',
        ids: selected.map((c) => c.userCardId),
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
  const ownedCount = data?.totalCount ?? 0;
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
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <BookMarked className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-white">Sign in to see your collection</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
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
    <div className="space-y-6">
      {/* ------------------------------------------------------------ Summary */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-slate-400">
          {ownedCount > 0 ? (
            <>
              <span className="font-mono tabular-nums text-white">{formatNumber(ownedCount)}</span>{' '}
              card{ownedCount === 1 ? '' : 's'} collected
            </>
          ) : (
            'Nothing collected yet'
          )}
        </p>

        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button
            type="button"
            className="btn-ghost text-red-300"
            disabled={commonBusy || bulkBusy || ownedCount === 0}
            onClick={() => void reviewCommonDiscard()}
          >
            {commonBusy ? 'Checking cards…' : 'Discard non-favorite Commons'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMultiSelect((active) => !active);
              setSelectedIds(new Set());
            }}
            aria-pressed={multiSelect}
            className={cn(
              'btn-ghost min-h-10',
              multiSelect && 'border-emerald-400/40 text-emerald-300',
            )}
          >
            {multiSelect ? (
              <X className="h-4 w-4" aria-hidden />
            ) : (
              <ListChecks className="h-4 w-4" aria-hidden />
            )}
            {multiSelect ? 'Exit selection' : 'Select multiple'}
          </button>
          <span className="flex items-center gap-1.5 text-slate-400">
            <WikicoinIcon />
            <span className="font-mono tabular-nums text-white">
              {coins === null ? '-' : formatNumber(coins)}
            </span>
            <span className="text-xs text-slate-500">WikiCoins</span>
          </span>
        </div>
      </div>

      {/* ------------------------------------------------------------ Filters */}
      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[14rem] flex-1">
            <label
              htmlFor="collection-search"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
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
                className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="min-w-[10rem]">
            <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Tag
            </span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by tag">
              <button
                type="button"
                onClick={() => setTag(null)}
                aria-pressed={tag === null}
                className={cn(
                  'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                  tag === null
                    ? 'bg-white/10 text-white ring-slate-400'
                    : 'bg-surface-raised/60 text-slate-400 ring-surface-border hover:text-slate-200',
                )}
              >
                All tags
              </button>
              <button
                type="button"
                onClick={() => setTag('__UNTAGGED__')}
                aria-pressed={tag === '__UNTAGGED__'}
                className={cn(
                  'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                  tag === '__UNTAGGED__'
                    ? 'bg-white/10 text-white ring-slate-400'
                    : 'bg-surface-raised/60 text-slate-400 ring-surface-border hover:text-slate-200',
                )}
              >
                Untagged
              </button>
              {userTags.map((entry) => {
                const active = tag === entry;
                return (
                  <button
                    key={entry}
                    type="button"
                    onClick={() => setTag(entry)}
                    aria-pressed={active}
                    style={active ? undefined : tagColorStyle(entry, tagColors)}
                    className={cn(
                      'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                      active
                        ? 'bg-white/10 text-white ring-slate-400'
                        : 'bg-surface-raised/60 ring-surface-border',
                    )}
                  >
                    {stripTagHashes(entry)}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="collection-sort"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              Sort / filter
            </label>
            <select
              id="collection-sort"
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
              className="min-w-36 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            >
              <option value="rarity">Rarity</option>
              <option value="name">Name</option>
              <option value="favorites">Favorites</option>
              <option value="date-added">Date added</option>
            </select>
          </div>

          <fieldset>
            <legend className="mb-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Card size
            </legend>
            <div className="inline-flex rounded-lg border border-surface-border bg-surface-sunken p-0.5">
              {(['small', 'medium', 'large'] as const).map((size) => (
                <button
                  key={size}
                  type="button"
                  aria-label={`${size[0]!.toUpperCase()}${size.slice(1)} cards`}
                  aria-pressed={cardSize === size}
                  onClick={() => changeCardSize(size)}
                  className={cn(
                    'min-h-9 min-w-14 rounded-md px-3 text-sm capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400',
                    cardSize === size
                      ? 'bg-emerald-400/15 text-emerald-300'
                      : 'text-slate-400 hover:bg-white/5 hover:text-white',
                  )}
                >
                  {size}
                </button>
              ))}
            </div>
          </fieldset>

          {userCollections.length > 0 ? (
            <div>
              <label
                htmlFor="collection-collection"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
              >
                Collection
              </label>
              <select
                id="collection-collection"
                value={collection ?? ''}
                onChange={(event) => setCollection(event.target.value || null)}
                className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="">All collections</option>
                {userCollections.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {hasFilters ? (
            <button type="button" onClick={clearFilters} className="btn-ghost pb-0.5">
              <X className="h-4 w-4" aria-hidden />
              Clear
            </button>
          ) : null}
        </div>

        <RarityFilters
          selected={rarities}
          onToggle={toggleRarity}
          onClear={() => setRarities(new Set())}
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

      {sessionExpired ? (
        <p role="alert" className="text-sm text-amber-300">
          Your session expired.{' '}
          <Link href="/login?callbackUrl=/collection">Sign in again to view your collection.</Link>
        </p>
      ) : null}
      <CollectionOrganizer stats={data?.stats} onChanged={() => void load()} />
      {/* --------------------------------------------------------------- Grid */}
      {isLoading && cards.length === 0 ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">Loading your collection</span>
        </div>
      ) : cards.length > 0 ? (
        <>
          <ul
            aria-label="Your cards"
            data-card-size={cardSize}
            className={cn(
              'grid transition-opacity',
              CARD_GRID_CLASSES[cardSize],
              // Dim rather than unmount while refetching, so the grid does not
              // collapse and reflow on every keystroke.
              isLoading && 'opacity-60',
            )}
          >
            {stacks.map((stack) => {
              const card = stack.representative;
              return (
                <li key={stack.key} className="relative">
                  {card.lockReason ? (
                    <p className="mb-1 text-xs text-amber-300">Locked · {card.lockReason}</p>
                  ) : null}
                  <WikiCard
                    card={card}
                    onSelect={() => (multiSelect ? toggleStackSelection(stack) : setDetails(card))}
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
                          onClick={() => void toggleFavorite(card)}
                          aria-pressed={card.isFavorite}
                          aria-label={
                            card.isFavorite
                              ? `Unfavorite ${card.displayTitle}`
                              : `Favorite ${card.displayTitle}`
                          }
                          title={card.isFavorite ? 'Remove favorite' : 'Mark as favorite'}
                          className="rounded-md bg-white/70 p-1 shadow-sm backdrop-blur-sm transition-colors hover:text-amber-500"
                        >
                          <Star
                            className={cn(
                              'h-4 w-4',
                              card.isFavorite ? 'text-amber-500' : 'text-slate-900/30',
                            )}
                            aria-hidden
                            fill={card.isFavorite ? 'currentColor' : 'none'}
                          />
                        </button>
                      )
                    }
                  />
                  {(card.ownedCopyCount ?? stack.copies.length) > 1 ? (
                    <span
                      aria-label={`${card.ownedCopyCount ?? stack.copies.length} copies`}
                      title={`${card.ownedCopyCount ?? stack.copies.length} copies in your collection`}
                      className="absolute bottom-14 right-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white ring-1 ring-white/30"
                    >
                      +{(card.ownedCopyCount ?? stack.copies.length) - 1}
                    </span>
                  ) : null}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-0.5">
                    {card.tags.map((entry) => (
                      <span
                        key={entry}
                        style={tagColorStyle(entry, tagColors)}
                        className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-inset ring-surface-border"
                      >
                        {stripTagHashes(entry)}
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => setTagEditor(card)}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-inset ring-surface-border transition-colors hover:text-slate-200"
                      aria-label={`Edit tags for ${card.displayTitle}`}
                    >
                      <Pencil className="h-3 w-3" aria-hidden />
                      Tags
                    </button>
                  </div>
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
            <span className="text-sm text-slate-400">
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

          {multiSelect ? (
            <div className="fixed inset-x-3 bottom-4 z-30 mx-auto flex max-w-4xl flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-zinc-950/95 p-3 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2">
              <span className="mr-1 text-sm text-slate-300">
                <strong className="text-emerald-300">{selectedIds.size}</strong> selected
              </span>
              <button
                type="button"
                className="btn-ghost"
                onClick={() =>
                  setSelectedIds(
                    cards.every((c) => selectedIds.has(c.userCardId))
                      ? new Set()
                      : new Set(cards.map((c) => c.userCardId)),
                  )
                }
                disabled={cards.length === 0}
              >
                {cards.every((c) => selectedIds.has(c.userCardId))
                  ? 'Deselect page'
                  : 'Select all on page'}
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setBulkTagMode('add')}
                disabled={selectedIds.size === 0 || bulkBusy}
              >
                <Tag className="h-4 w-4" aria-hidden />
                Add tag
              </button>
              {cards.some((card) => selectedIds.has(card.userCardId) && card.tags.length > 0) ? (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setBulkTagMode('remove')}
                  disabled={selectedIds.size === 0 || bulkBusy}
                >
                  Remove tag
                </button>
              ) : null}
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void applyBulkFavorite(true)}
                disabled={selectedIds.size === 0 || bulkBusy}
              >
                Favorite selected
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void applyBulkFavorite(false)}
                disabled={selectedIds.size === 0 || bulkBusy}
              >
                Remove favorites
              </button>
              <button
                type="button"
                className="btn-ghost border-red-500/30 text-red-300 hover:bg-red-500/10 hover:text-red-200"
                onClick={() => setConfirmBulkDust(true)}
                disabled={selectedIds.size === 0 || bulkBusy}
              >
                Discard selected
              </button>
              {bulkBusy ? (
                <Loader2
                  className="h-4 w-4 animate-spin text-emerald-300"
                  aria-label="Updating cards"
                />
              ) : null}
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

      {tagEditor ? (
        <TagEditorModal
          card={tagEditor}
          onClose={() => setTagEditor(null)}
          onSaved={() => {
            setTagEditor(null);
            void load();
          }}
        />
      ) : null}

      {bulkTagMode ? (
        <BulkTagModal
          mode={bulkTagMode}
          tags={[
            ...new Set(
              cards.filter((card) => selectedIds.has(card.userCardId)).flatMap((card) => card.tags),
            ),
          ].sort((a, b) => a.localeCompare(b))}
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
            <h2 id="discard-common-title" className="text-lg font-semibold text-white">
              Discard non-favorite Common cards?
            </h2>
            <p id="discard-common-description" className="text-sm leading-6 text-slate-300">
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
            <p className="text-sm leading-6 text-slate-400">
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
                className="btn-primary bg-red-600 hover:bg-red-500"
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
              <h2 className="text-base font-semibold text-white">Discard selected cards?</h2>
              <button
                type="button"
                onClick={() => setConfirmBulkDust(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-surface-raised hover:text-slate-100"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <p className="text-sm leading-6 text-slate-400">
              This permanently removes {selectedIds.size} selected card{' '}
              {selectedIds.size === 1 ? 'copy' : 'copies'} and credits 1 WikiCoin for each.
              Favorites and cards locked in an auction, trade, or battle are protected.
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

      <TradeUpPanel onCrafted={() => void load()} />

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
            ? `You have ${formatNumber(ownedCount)} cards, but none match. Try a different search term or widen the rarity filter.`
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
      description="Open a pack to start your collection."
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
          <h2 className="text-base font-semibold text-white">
            {mode === 'add' ? 'Add a tag to selected cards' : 'Remove a tag from selected cards'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-surface-raised hover:text-slate-100"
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
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          ) : (
            <select
              autoFocus
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-label="Tag to remove"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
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

function TagEditorModal({
  card,
  onClose,
  onSaved,
}: {
  card: CollectionCard;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(card.tags.join(', '));
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

  // Live counter, cleaned exactly like the server parses: hashes stripped,
  // blanks dropped, case-insensitive dedupe. What you see is what stores.
  const enteredTags = draft
    .split(',')
    .map((entry) => stripTagHashes(entry.trim()).trim().replace(/\s+/g, ' '))
    .filter((entry) => entry.length > 0);
  const enteredCount = new Set(enteredTags.map((entry) => entry.toLowerCase())).size;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setIsSaving(true);
    setFeedback(null);
    try {
      const tags = draft
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      const saved = await setCardTags(card.userCardId, tags);
      // Adopt the server-normalised set so the UI shows exactly what stored.
      setDraft(saved.tags.join(', '));
      notify('Tags saved.', 'success');
      onSaved();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not save the tags.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Edit tags for ${card.displayTitle}`}
        className="panel w-full max-w-md space-y-4 p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="truncate text-base font-semibold text-white">
            Tags · {card.displayTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <form onSubmit={save} className="space-y-3">
          <div>
            <label
              htmlFor="card-tags"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              Comma-separated tags (max 10, 24 chars each)
            </label>
            <input
              id="card-tags"
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="trade-bait, deck fire"
              maxLength={10 * (TAG_MAX_LENGTH + 2)}
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <p
              className="mt-1 text-right font-mono text-[11px] tabular-nums text-slate-500"
              aria-live="polite"
            >
              {enteredCount}/{MAX_TAGS_PER_CARD} tags
            </p>
          </div>
          {feedback ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              {feedback}
            </p>
          ) : null}
          <button type="submit" disabled={isSaving} className="btn-primary w-full">
            {isSaving ? 'Saving…' : 'Save tags'}
          </button>
        </form>
      </div>
    </div>
  );
}
