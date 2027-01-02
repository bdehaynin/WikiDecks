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

import { focusFirstItem, moveInMenu } from '@/components/keyboard-groups';
import { useTagColors } from './tag-color-provider';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  BookMarked,
  Brush,
  Check,
  ChevronDown,
  Copy,
  ListChecks,
  Loader2,
  LogIn,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
  Heart,
  Sparkles,
  StarOff,
  TagPlus,
  TagX,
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
  setPileFavorite,
  type CollectionCard,
  type CollectionResponse,
} from '@/lib/api-client';
import { useFirstFew } from '@/lib/first-few';
import { type RarityTier } from '@/lib/scoring';
import { RarityFilters } from './rarity-filters';
import { CategoryFilter } from './category-filter';
import { SelectMenu } from './select-menu';
import type { CategoryChoice } from '@/lib/category-search';
import {
  AnimatedFavoriteStar,
  FAVORITE_CORNER_BUTTON_CLASS,
  FAVORITE_CORNER_STAR_CLASS,
  FavoriteStar,
} from './cards/favorite-star';
import { stripTagHashes, TAG_MAX_LENGTH, uniqueTags } from '@/lib/tags';
import { tagColor } from '@/lib/tag-colors';
import { formatCount, formatNumber, formatWikicoins } from '@/lib/format';
import { dustValue } from '@/lib/card-details';
import { cardNeighbours } from '@/lib/card-neighbours';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { cn } from '@/lib/cn';

import { PLAYER_AUCTION_SALE_EVENT, usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';
import { WikicoinIcon } from './wikicoin-icon';
import { CardDetailsModal } from './cards/card-details-modal';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { CollectionOrganizer } from './collection-organizer';
import { groupCopies, pickCopies } from '@/lib/collection-groups';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useSearchSort } from '@/lib/use-search-sort';
import {
  CardGridLoading,
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  useCardGridSize,
} from './card-grid-size';
import { ConfirmDialog } from './confirm-dialog';
import { CopiesBadge } from './copies-badge';
import { useBackToClose } from './use-back-to-close';
import { useDialogControls } from './use-dialog-controls';
import { useKeptPlace } from './use-kept-place';

const PAGE_LIMIT = 50;
/** Most copies one bulk request accepts (`/api/collection/manage`). */
const BULK_LIMIT = 500;
/** Tag-filter value for copies with no tag. */
const UNTAGGED = '__UNTAGGED__';

type CollectionSort = 'rarity' | 'name' | 'date-added' | 'attack' | 'defense';

/** Sort choices, shown as one segmented control instead of a dropdown. */
const SORT_OPTIONS: ReadonlyArray<{ value: CollectionSort; label: string }> = [
  { value: 'rarity', label: 'Rarity' },
  { value: 'name', label: 'Name' },
  { value: 'date-added', label: 'Newest' },
  { value: 'attack', label: 'Attack' },
  { value: 'defense', label: 'Defense' },
];

/** What Back brings back (see `useKeptPlace`). */
interface KeptCollection {
  search: string;
  rarities: Set<RarityTier>;
  sortBy: CollectionSort;
  searchSort: CollectionSort | 'best';
  favoritesOnly: boolean;
  duplicatesOnly: boolean;
  shinyOnly: boolean;
  friendsWant: boolean;
  tagFilter: string[];
  category: CategoryChoice | null;
  pageIndex: number;
  data: CollectionResponse | null;
}

export function CollectionView() {
  const { kept, keep } = useKeptPlace<KeptCollection>('collection');
  const { data: session, status } = useSession();
  const { colors: tagColors } = useTagColors();
  const { setCoins } = usePlayer();

  const [search, setSearch] = useState(kept?.search ?? '');
  const [pageIndex, setPageIndex] = useState(kept?.pageIndex ?? 0);
  const [sessionExpired, setSessionExpired] = useState(false);
  const debouncedSearch = useDebouncedValue(search);
  // Inclusive-OR tier filter: an empty set means "all rarities".
  const [rarities, setRarities] = useState<Set<RarityTier>>(kept?.rarities ?? new Set());
  const [listSort, setListSort] = useState<CollectionSort>(kept?.sortBy ?? 'rarity');
  const {
    sort: sortBy,
    setSort: setSortBy,
    searchSort,
    bestOption,
  } = useSearchSort(debouncedSearch, listSort, setListSort, kept?.searchSort);
  const sortOptions = [...bestOption, ...SORT_OPTIONS];
  const [favoritesOnly, setFavoritesOnly] = useState(kept?.favoritesOnly ?? false);
  const [duplicatesOnly, setDuplicatesOnly] = useState(kept?.duplicatesOnly ?? false);
  const [shinyOnly, setShinyOnly] = useState(kept?.shinyOnly ?? false);
  const [friendsWant, setFriendsWant] = useState(kept?.friendsWant ?? false);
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
  const [tagFilter, setTagFilter] = useState<string[]>(kept?.tagFilter ?? []);
  const [category, setCategory] = useState<CategoryChoice | null>(kept?.category ?? null);
  const [details, setDetails] = useState<CollectionCard | null>(null);
  const [gridSize, setGridSize] = useCardGridSize();
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Without a place to go back to, the first page as last seen shows while it is read again.
  const playerId = session?.user?.id;
  const [data, setData] = useState<CollectionResponse | null>(
    () => kept?.data ?? lastAnswer<CollectionResponse>('collection', playerId),
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { notify } = useToast();

  const isSignedIn = Boolean(session?.user);

  // Guards against a slow earlier response overwriting a newer one.
  const requestId = useRef(0);
  // Star taps so far, those still being saved, and whether the page must be read again after them.
  const starTaps = useRef(0);
  const starsSaving = useRef(0);
  const starsStale = useRef(false);

  const plain =
    sortBy === 'rarity' &&
    !debouncedSearch &&
    rarities.size === 0 &&
    !favoritesOnly &&
    !duplicatesOnly &&
    !shinyOnly &&
    !friendsWant &&
    tagFilter.length === 0 &&
    !category;
  const loadedPlain = useRef(false);
  /**
   * How many cards the player had when the totals, tags and sets on screen were read; null
   * when they must be read. A filter or a page changes none of them, so only the first read
   * and the ones after a change to the cards ask for them.
   */
  const menusReadAt = useRef<number | null>(null);

  const load = useCallback(
    async (nextOffset = 0, withMenus = menusReadAt.current === null) => {
      if (!isSignedIn) {
        menusReadAt.current = null;
        setData(null);
        return;
      }

      const id = ++requestId.current;
      const taps = starTaps.current;
      // Until this answer shows: a filter changed meanwhile drops it, and must ask again.
      if (withMenus) menusReadAt.current = null;
      setIsLoading(true);
      setError(null);

      try {
        const payload = await getCollection({
          q: debouncedSearch,
          rarities: [...rarities],
          sort: sortBy,
          favoritesOnly,
          duplicatesOnly,
          shinyOnly,
          friendsWant,
          tags: tagFilter.filter((entry) => entry !== UNTAGGED),
          untagged: tagFilter.includes(UNTAGGED),
          stats: withMenus,
          facets: withMenus,
          category: category?.kind === 'exact' ? category.value : null,
          categoryText: category?.kind === 'contains' ? category.value : null,
          piles: true,
          limit: PAGE_LIMIT,
          offset: nextOffset,
        });

        if (id !== requestId.current) return; // a newer request won
        const matching = payload.pileTotal ?? payload.totalCount;
        if (payload.cards.length === 0 && nextOffset > 0 && matching > 0) {
          // The last cards of the last page are gone: show the page before.
          void load(Math.floor((matching - 1) / PAGE_LIMIT) * PAGE_LIMIT, withMenus);
          return;
        }

        loadedPlain.current = plain;
        // Cards came or went elsewhere (a sale, a pack in another tab): read them again next time.
        menusReadAt.current =
          withMenus || payload.totalCount === menusReadAt.current ? payload.totalCount : null;
        setData((current) =>
          withMenus || !current
            ? payload
            : {
                ...payload,
                stats: current.stats,
                userTags: current.userTags,
                userCollections: current.userCollections,
                userCollectionCounts: current.userCollectionCounts,
                friendsWant: current.friendsWant,
              },
        );
        setPageIndex(Math.floor(nextOffset / PAGE_LIMIT));
        setSessionExpired(false);
        // Keep the navbar balance in step with what the server just reported.
        setCoins(payload.coins);
        // A star tapped meanwhile is missing from this answer.
        if (taps !== starTaps.current) {
          if (starsSaving.current > 0) starsStale.current = true;
          else void load(nextOffset, withMenus);
        }
      } catch (cause) {
        if (id !== requestId.current) return;
        // A lapsed session is a normal state, not an error banner.
        if (cause instanceof ApiError && cause.status === 401) {
          menusReadAt.current = null;
          setData(null);
          setSessionExpired(true);
          return;
        }
        setError(errorMessage(cause, 'Could not load your collection.'));
      } finally {
        if (id === requestId.current) setIsLoading(false);
      }
    },
    [
      debouncedSearch,
      isSignedIn,
      rarities,
      setCoins,
      tagFilter,
      category,
      sortBy,
      favoritesOnly,
      duplicatesOnly,
      shinyOnly,
      friendsWant,
      plain,
    ],
  );

  // Back on the page that was left, read again: its cards may have moved since.
  const keptPage = useRef(kept?.data ? kept.pageIndex : 0);
  useEffect(() => {
    void load(keptPage.current * PAGE_LIMIT);
    keptPage.current = 0;
  }, [load]);

  // The connection is back: load what the filters ask for without waiting for a tap.
  useEffect(() => {
    if (!error || data === null) return;
    const again = () => void load();
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [error, data, load]);
  useEffect(() => {
    // Not while the cards of a filter just cleared are still on screen.
    if (plain && loadedPlain.current && pageIndex === 0 && data && !isLoading)
      keepAnswer('collection', playerId, data);
  }, [plain, pageIndex, data, isLoading, playerId]);
  useEffect(() => {
    keep({
      search: debouncedSearch,
      rarities,
      sortBy: listSort,
      searchSort,
      favoritesOnly,
      duplicatesOnly,
      shinyOnly,
      friendsWant,
      tagFilter,
      category,
      pageIndex,
      data: isLoading ? null : data,
    });
  });

  /** Read the page on screen again after a change to its cards. */
  const reload = useCallback(async () => {
    await load(pageIndex * PAGE_LIMIT, true);
  }, [load, pageIndex]);
  // For answers that arrive after the player moved on: reads the page they are on now.
  const latestReload = useRef(reload);
  useEffect(() => {
    latestReload.current = reload;
  }, [reload]);

  // A lot of the player's just closed: a card was won, sold or came back.
  useEffect(() => {
    const again = () => void latestReload.current();
    window.addEventListener(PLAYER_AUCTION_SALE_EVENT, again);
    return () => window.removeEventListener(PLAYER_AUCTION_SALE_EVENT, again);
  }, []);

  const gridTop = useRef<HTMLDivElement>(null);
  function goToPage(page: number) {
    void load(page * PAGE_LIMIT);
    gridTop.current?.scrollIntoView?.({ block: 'start' });
  }

  useBackToClose(commonDiscard !== null, () => {
    if (!commonBusy) setCommonDiscard(null);
  });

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
  }, [
    debouncedSearch,
    rarities,
    tagFilter,
    category,
    sortBy,
    favoritesOnly,
    duplicatesOnly,
    shinyOnly,
    friendsWant,
  ]);

  // Keep the tag filter valid: a retag can orphan the selected value.
  const userTags = uniqueTags([
    ...(data?.stats?.tagOptions.map((t) => t.name) ?? []),
    ...(data?.userTags ?? []),
  ]);
  useEffect(() => {
    // Nothing loaded yet: filters kept from Back are not orphans.
    if (!data) return;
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

  // Same orphan guard for a picked category.
  const userCollections = data?.userCollections ?? [];
  useEffect(() => {
    if (data && category?.kind === 'exact' && !userCollections.includes(category.value))
      setCategory(null);
    // Runs only when the category list itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.userCollections]);

  const hasFilters = Boolean(
    search ||
    rarities.size > 0 ||
    favoritesOnly ||
    duplicatesOnly ||
    shinyOnly ||
    friendsWant ||
    tagFilter.length > 0 ||
    category,
  );

  // Shown on the phone's Filters button: how many are set behind it.
  const activeFilters =
    rarities.size +
    tagFilter.length +
    [favoritesOnly, duplicatesOnly, shinyOnly, friendsWant, category].filter(Boolean).length;

  const wantedShown = friendsWant || (data?.friendsWant ?? 0) > 0;

  const clearFilters = useCallback(() => {
    setSearch('');
    setRarities(new Set());
    setListSort('rarity');
    setFavoritesOnly(false);
    setDuplicatesOnly(false);
    setShinyOnly(false);
    setFriendsWant(false);
    setTagFilter([]);
    setCategory(null);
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
   * copy that can be one is a favorite, and a tap protects (or releases) them.
   */
  // With a tag or favorites filter the star is about the copies shown. Without
  // one, a pile can go on past this page, and the star covers it all.
  const wholePiles = !favoritesOnly && tagFilter.length === 0;
  /** Copies of a pile held by a trade or a battle: they cannot take a star for now. */
  const [unstarrable, setUnstarrable] = useState<ReadonlyMap<string, number>>(new Map());
  const starQueues = useRef(new Map<string, Promise<unknown>>());
  async function toggleFavorite(copies: CollectionCard[]) {
    const pile = wholePiles && hiddenCopies(copies) > 0 ? copies[0] : undefined;
    const next = !isStackFavorite(copies, wholePiles, unstarrable);
    const targets = next ? starrable(copies) : copies;
    const ids = new Set(targets.map((copy) => copy.userCardId));
    starTaps.current += 1;
    starsSaving.current += 1;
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
                    ...(pile ? { pileProtected: next ? entry.pileCount : 0 } : {}),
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
      // One at a time for a pile: two quick taps sent together could arrive in the wrong order.
      // A save that never gets an answer holds back the next one for a while only.
      const queue = copies[0] ? pileKey(copies[0]) : '';
      const before = Promise.race([
        starQueues.current.get(queue),
        new Promise((resolve) => setTimeout(resolve, STAR_WAIT_MS)),
      ]);
      const save = (starQueues.current.has(queue) ? before : Promise.resolve()).then(
        (): Promise<unknown> =>
          pile
            ? setPileFavorite(pile.id, pile.variant.isShiny, next).then(({ skipped }) =>
                setUnstarrable((known) => new Map(known).set(pileKey(pile), skipped)),
              )
            : targets.length === 1
              ? setFavorite(targets[0]!.userCardId, next)
              : manageCollection({ action: next ? 'favorite' : 'unfavorite', ids: [...ids] }),
      );
      const settled = save.catch(() => {});
      starQueues.current.set(queue, settled);
      await save;
      // The copies further down changed too: read their stars and counts again.
      if (pile) starsStale.current = true;
    } catch (cause) {
      const message = errorMessage(cause, 'Could not update this favorite.');
      setError(message);
      notify(message);
      starsStale.current = true;
    } finally {
      starsSaving.current -= 1;
      // Not before the last star is saved: the answer would show the others as they were.
      if (starsSaving.current === 0 && starsStale.current) {
        starsStale.current = false;
        void latestReload.current();
      }
    }
  }

  /**
   * What "Select page" and "Select all" pick. With the Duplicates filter that is the extra copies:
   * one of each card stays out, so cleaning up never takes the last one. A shiny copy is never an
   * extra.
   */
  function selectable(found: CollectionCard[]): string[] {
    if (!duplicatesOnly) return found.map((card) => card.userCardId);
    const piles = new Map<string, CollectionCard[]>();
    for (const card of found) piles.set(card.id, [...(piles.get(card.id) ?? []), card]);
    const shiny = new Set(
      found.filter((card) => card.variant?.isShiny).map((card) => card.userCardId),
    );
    return [...piles.values()]
      .flatMap((pile) => pickCopies(pile, pile.length - 1))
      .filter((id) => !shiny.has(id));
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
        duplicatesOnly,
        shinyOnly,
        friendsWant,
        tags: tagFilter.filter((entry) => entry !== UNTAGGED),
        untagged: tagFilter.includes(UNTAGGED),
        category: category?.kind === 'exact' ? category.value : null,
        categoryText: category?.kind === 'contains' ? category.value : null,
        limit: BULK_LIMIT,
        offset: 0,
        facets: false,
      });
      for (const card of payload.cards) seenCopies.current.set(card.userCardId, card);
      setSelectedIds(new Set(selectable(payload.cards)));
    } catch (cause) {
      notify(errorMessage(cause, 'Could not select every matching card.'));
    } finally {
      setSelectingAll(false);
    }
  }

  function selectFromStack(copies: CollectionCard[], count: number) {
    const picked = pickCopies(copies, count);
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const copy of copies) next.delete(copy.userCardId);
      for (const id of picked) next.add(id);
      return next;
    });
  }

  async function applyBulkFavorite(isFavorite: boolean) {
    const selected = [...selectedIds];
    if (selected.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const result = await manageInBatches({
        action: isFavorite ? 'favorite' : 'unfavorite',
        ids: selected,
      });
      notify(
        `${formatNumber(result.updated)} card${result.updated === 1 ? '' : 's'} ${isFavorite ? 'added to' : 'removed from'} favorites${result.skipped ? `, skipped ${formatNumber(result.skipped)}` : ''}.`,
        'success',
      );
      setSelectedIds(new Set());
      void latestReload.current();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not update the selected cards.'));
      void latestReload.current();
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
      const result = await manageInBatches({
        action: mode === 'add' ? 'add-tag' : 'remove-tag',
        ids: selected,
        tag: normalized,
      });
      notify(
        `Updated ${formatCount(result.updated, 'copy', 'copies')}${result.skipped ? `, skipped ${result.skipped}` : ''}.`,
        'success',
      );
      setBulkTagMode(null);
      setSelectedIds(new Set());
      void latestReload.current();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not update tags on every selected card.'));
      void latestReload.current();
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
      void reload();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not discard cards.'));
      setCommonDiscard(null);
      void reload();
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
      const result = await manageInBatches({
        action: 'discard',
        ids: selected,
      });
      setCoins(result.coins);
      notify(
        `Discarded ${formatCount(result.updated, 'copy', 'copies')} for ${formatWikicoins(result.coinsCredited)}${result.skipped ? `, skipped ${result.skipped}` : ''}.`,
        'success',
      );
      setSelectedIds(new Set());
      setConfirmBulkDust(false);
      void reload();
    } catch (cause) {
      // A large selection goes in several requests: the first ones may be through.
      notify(
        errorMessage(cause, 'Could not discard the selected cards.') +
          (selected.length > BULK_LIMIT ? ' Some of them may already be discarded.' : ''),
      );
      if (selected.length > BULK_LIMIT) {
        setSelectedIds(new Set());
        setConfirmBulkDust(false);
      }
      void reload();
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
  // Favorites, showcase cards and copies held by an auction, trade or battle are skipped; each
  // discarded copy pays by its rarity (1 for a Common up to 100 for a Legendary).
  const discardableCopies = selectedCopies.filter(
    (copy) => !copy.isFavorite && !copy.inAuction && !copy.lockReason && !copy.inShowcase,
  );
  const discardable = discardableCopies.length;
  const discardedShinies = discardableCopies.filter((copy) => copy.variant?.isShiny).length;
  const discardedOf = new Map<string, number>();
  for (const copy of discardableCopies) {
    discardedOf.set(copy.id, (discardedOf.get(copy.id) ?? 0) + 1);
  }
  const lastCopies = new Set(
    discardableCopies
      .filter((copy) => (discardedOf.get(copy.id) ?? 0) >= (copy.ownedCopyCount ?? 1))
      .map((copy) => copy.id),
  ).size;
  const pageSelected =
    selectable(cards).length > 0 && selectable(cards).every((id) => selectedIds.has(id));
  const discardCoins = discardableCopies.reduce((sum, copy) => sum + dustValue(copy.rarity), 0);
  const ownedCount = data?.totalCount ?? 0;
  // A player who owns nothing yet sees only the empty state and its
  // "Open your free packs" button, not tools for cards they do not have.
  const ownsNothing = data !== null && ownedCount === 0 && !hasFilters && !isLoading;
  const filteredCount = data?.filteredCount ?? ownedCount;
  const pileTotal = data?.pileTotal ?? filteredCount;
  // Duplicate copies stack per card + treatment; variants stay separate.
  // Computed inline over the loaded page(s): `cards` is a fresh array per
  // render, so memoising on it would never hit.
  const stacks = groupCopies(cards, {
    cardId: (card) => card.id,
    variant: (card) => card.variant,
    inAuction: (card) => card.inAuction,
    isFree: (card) => !card.isFavorite && !card.lockReason && !card.inAuction && !card.inShowcase,
  });
  const drawnStacks = useFirstFew(stacks);
  const stackCopies = stacks.reduce((sum, stack) => sum + stack.copies.length, 0);

  // ------------------------------------------------------------- signed out
  // The page's own outline, not a spinner: on a slow phone this is on screen for seconds.
  if (status === 'loading') {
    return (
      <div className="space-y-6 max-sm:space-y-4">
        <div aria-hidden className="h-[3.75rem] lg:h-10" />
        <div aria-hidden className="panel h-16 sm:h-32" />
        <CardGridLoading size={gridSize} label="Loading your collection" />
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <BookMarked className="h-10 w-10 text-ink-muted" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to see your collection</h2>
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
          'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 lg:flex-nowrap',
          ownsNothing && 'hidden',
        )}
      >
        {data === null ? (
          // As tall as the statistics that take its place, so nothing below moves.
          <p className="text-sm text-ink-muted max-lg:w-full max-sm:text-xs sm:min-h-10">
            {error ? null : 'Loading your collection…'}
          </p>
        ) : ownsNothing ? null : (
          <CollectionOrganizer stats={data.stats} onChanged={() => void reload()} />
        )}

        <div className="flex shrink-0 items-center gap-2 text-sm max-lg:w-full max-lg:flex-wrap">
          <div className="relative" ref={cleanupRef}>
            <button
              type="button"
              onClick={() => setCleanupOpen((open) => !open)}
              aria-expanded={cleanupOpen}
              aria-haspopup="menu"
              className="btn-ghost min-h-9 whitespace-nowrap px-2.5 text-xs max-[400px]:px-2 sm:text-sm"
            >
              <Brush className="h-4 w-4" aria-hidden />
              Clean up
              <ChevronDown className="h-3.5 w-3.5 max-[400px]:hidden" aria-hidden />
            </button>
            {cleanupOpen ? (
              // Opens to the right of its button, so it never runs off a phone screen.
              <div
                ref={focusFirstItem}
                role="menu"
                onKeyDown={moveInMenu}
                aria-label="Clean up"
                className="absolute left-0 top-full z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] space-y-1 rounded-xl border border-surface-border bg-surface-raised p-1.5 shadow-xl"
              >
                <Link
                  href="/collection/trade-up"
                  role="menuitem"
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm text-ink-body hover:bg-surface-sunken"
                >
                  Trade up duplicates
                </Link>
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
              'btn-ghost min-h-9 whitespace-nowrap px-2.5 text-xs max-[400px]:px-2 sm:text-sm',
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
          <div className="ml-auto lg:ml-1">
            <CardGridSizeControl size={gridSize} onChange={setGridSize} />
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------ Filters */}
      {/* Phones show the search and a Filters button, like the Catalog, so the cards start higher.
          Every panel is its own stacking context (backdrop blur), so this one is raised for
          its open menus to cover the statistics and the cards below. */}
      <div
        className={cn(
          'panel relative z-20 flex flex-wrap items-center gap-2.5 p-4 max-sm:p-3',
          ownsNothing && 'hidden',
        )}
      >
        <div className="min-w-0 flex-1 max-sm:basis-full sm:min-w-[18rem]">
          <label htmlFor="collection-search" className="sr-only">
            Search
          </label>
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                aria-hidden
              />
              <input
                id="collection-search"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search your cards…"
                className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <button
              type="button"
              onClick={() => setFiltersOpen((open) => !open)}
              aria-expanded={filtersOpen}
              aria-controls="collection-filters"
              className="inline-flex min-h-9 shrink-0 items-center gap-2 rounded-lg border border-surface-border bg-surface-sunken px-3 text-sm text-ink-body sm:hidden"
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
              Filters
              {activeFilters > 0 ? (
                <span className="rounded-full bg-sky-500/20 px-1.5 font-mono text-xs text-sky-700 dark:text-sky-300">
                  {activeFilters}
                </span>
              ) : null}
            </button>
          </div>
        </div>

        {/* On a wide screen the menus join the search on one line, and the chips share the next. */}
        <div
          id="collection-filters"
          className={cn('w-full space-y-2.5 sm:contents', !filtersOpen && 'max-sm:hidden')}
        >
          <div className="grid grid-cols-2 gap-2 sm:w-[22rem]">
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
              </div>
            </FilterMenu>
            <FilterMenu
              label="Sort"
              showLabel
              summary={sortOptions.find((option) => option.value === sortBy)?.label ?? 'Rarity'}
              align="right"
            >
              {(close) => (
                <div
                  role="radiogroup"
                  aria-label="Sort"
                  onKeyDown={moveInMenu}
                  className="space-y-0.5"
                >
                  {sortOptions.map((option) => (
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

          <RarityFilters
            shortOnPhones
            selected={rarities}
            onToggle={toggleRarity}
            onClear={() => setRarities(new Set())}
          />

          {/* `relative` lets the category suggestions use the full row on phones. */}
          <div
            className={cn(
              'relative flex items-center gap-2 max-sm:flex-wrap sm:min-w-0 sm:flex-1',
              wantedShown ? 'sm:basis-[42rem]' : 'sm:basis-[29rem]',
            )}
          >
            <button
              type="button"
              onClick={() => setFavoritesOnly((only) => !only)}
              aria-pressed={favoritesOnly}
              aria-label="Favorites only"
              className={cn(
                'inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium ring-1 ring-inset transition-colors max-sm:gap-1 max-sm:px-2',
                favoritesOnly
                  ? 'bg-amber-400/15 text-amber-700 ring-amber-400/60 dark:text-amber-300'
                  : 'text-ink-secondary ring-surface-border hover:text-ink',
              )}
            >
              <FavoriteStar filled={favoritesOnly} className="h-3.5 w-3.5" />
              Favorites
            </button>
            <button
              type="button"
              onClick={() => setDuplicatesOnly((only) => !only)}
              aria-pressed={duplicatesOnly}
              className={cn(
                'inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium ring-1 ring-inset transition-colors max-sm:gap-1 max-sm:px-2',
                duplicatesOnly
                  ? 'bg-blue-500/15 text-blue-700 ring-blue-400/60 dark:text-blue-200'
                  : 'text-ink-secondary ring-surface-border hover:text-ink',
              )}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden />
              Duplicates
            </button>
            <button
              type="button"
              onClick={() => setShinyOnly((only) => !only)}
              aria-pressed={shinyOnly}
              className={cn(
                'inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium ring-1 ring-inset transition-colors max-sm:gap-1 max-sm:px-2',
                shinyOnly
                  ? 'bg-fuchsia-500/15 text-fuchsia-700 ring-fuchsia-400/60 dark:text-fuchsia-200'
                  : 'text-ink-secondary ring-surface-border hover:text-ink',
              )}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
              Shiny
            </button>
            {wantedShown ? (
              <button
                type="button"
                onClick={() => setFriendsWant((only) => !only)}
                aria-pressed={friendsWant}
                className={cn(
                  'inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium ring-1 ring-inset transition-colors max-sm:gap-1 max-sm:px-2',
                  friendsWant
                    ? 'bg-rose-500/15 text-rose-700 ring-rose-400/60 dark:text-rose-200'
                    : 'text-ink-secondary ring-surface-border hover:text-ink',
                )}
              >
                <Heart className="h-3.5 w-3.5" aria-hidden />
                Friends want
              </button>
            ) : null}
            {userCollections.length > 0 ? (
              <CategoryFilter
                options={userCollections.map((name) => ({
                  name,
                  count: data?.userCollectionCounts?.[name] ?? 0,
                }))}
                value={category}
                onChange={setCategory}
                className="flex-1 max-sm:order-last max-sm:basis-full sm:min-w-0 sm:max-w-sm"
              />
            ) : null}
            {hasFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                aria-label="Reset filters"
                className="ml-auto inline-flex min-h-9 shrink-0 items-center gap-1 px-1 text-xs font-medium text-ink-secondary hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                <span className="max-sm:sr-only">Reset filters</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {error && data !== null ? (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
          <button type="button" onClick={() => void load()} className="font-semibold underline">
            Try again
          </button>
        </p>
      ) : null}

      {sessionExpired ? (
        <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">
          Your session expired.{' '}
          <Link href="/login?callbackUrl=/collection">Sign in again to view your collection.</Link>
        </p>
      ) : null}
      {/* --------------------------------------------------------------- Grid */}
      {/* Nothing read yet counts as loading: the first frame called a full collection empty. */}
      {cards.length === 0 && (isLoading || (data === null && !error && !sessionExpired)) ? (
        <CardGridLoading size={gridSize} label="Loading your collection" />
      ) : cards.length > 0 ? (
        <>
          <div ref={gridTop} aria-hidden className="scroll-mt-20" />
          <ul
            className={cn(
              cardGridClassName(gridSize, 'transition-opacity'),
              // Dim rather than unmount while refetching, so the grid does not
              // collapse and reflow on every keystroke.
              isLoading && 'opacity-60',
            )}
          >
            {drawnStacks.map((stack) => {
              const card = stack.representative;
              const stackFavorite = isStackFavorite(stack.copies, wholePiles, unstarrable);
              const pileSize = stack.copies.length + (wholePiles ? hiddenCopies(stack.copies) : 0);
              const selectedCount = multiSelect
                ? stack.copies.filter((copy) => selectedIds.has(copy.userCardId)).length
                : 0;
              const stackSelected = selectedCount > 0;
              // A tap takes the whole pile or drops it; the stepper sets a part of it.
              const toggleStack = () =>
                selectFromStack(stack.copies, stackSelected ? 0 : stack.copies.length);
              return (
                <li key={stack.key} className="relative">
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
                      onSelect={() => (multiSelect ? toggleStack() : setDetails(card))}
                      size={cardContentSize(gridSize)}
                      gridDensity={gridSize}
                      action={
                        multiSelect ? (
                          <button
                            type="button"
                            onClick={toggleStack}
                            aria-pressed={stackSelected}
                            aria-label={`${stackSelected ? 'Deselect' : 'Select'} ${card.displayTitle}`}
                            className={cn(
                              'rounded-md border p-1 shadow-sm backdrop-blur-sm',
                              stackSelected
                                ? 'border-emerald-300 bg-emerald-400 text-emerald-950'
                                : 'border-white/60 bg-black/50 text-white',
                            )}
                          >
                            {stackSelected ? (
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
                              pileSize > 1
                                ? stackFavorite
                                  ? `Remove favorite from all ${pileSize} copies`
                                  : `Mark all ${pileSize} copies as favorite`
                                : stackFavorite
                                  ? 'Remove favorite'
                                  : 'Mark as favorite'
                            }
                            className={FAVORITE_CORNER_BUTTON_CLASS}
                          >
                            <AnimatedFavoriteStar
                              filled={stackFavorite}
                              onArt
                              className={FAVORITE_CORNER_STAR_CLASS}
                            />
                          </button>
                        )
                      }
                    />
                  </div>
                  {stackSelected && stack.copies.length > 1 ? (
                    <CopyStepper
                      title={card.displayTitle}
                      count={selectedCount}
                      total={stack.copies.length}
                      onChange={(count) => selectFromStack(stack.copies, count)}
                    />
                  ) : (
                    <CopiesBadge copies={card.ownedCopyCount ?? stack.copies.length} />
                  )}
                </li>
              );
            })}
          </ul>

          {/* One page shows everything: no count to read, no dead buttons. */}
          {pageIndex > 0 || pileTotal > PAGE_LIMIT ? (
            <>
              <p className="text-center text-xs text-ink-muted">
                Showing {formatNumber(stacks.length)} stack{stacks.length === 1 ? '' : 's'} (
                {formatNumber(stackCopies)} {stackCopies === 1 ? 'copy' : 'copies'}) of{' '}
                {formatNumber(ownedCount)} collected.
              </p>
              <nav
                aria-label="Collection pages"
                className="flex flex-wrap items-center justify-center gap-3"
              >
                <button
                  className="btn-ghost"
                  disabled={isLoading || pageIndex === 0}
                  onClick={() => goToPage(pageIndex - 1)}
                >
                  Previous
                </button>
                <span className="text-sm text-ink-muted">
                  Page {pageIndex + 1} / {Math.max(1, Math.ceil(pileTotal / PAGE_LIMIT))}
                </span>
                <button
                  className="btn-ghost"
                  disabled={isLoading || (pageIndex + 1) * PAGE_LIMIT >= pileTotal}
                  onClick={() => goToPage(pageIndex + 1)}
                >
                  Next
                </button>
              </nav>
            </>
          ) : null}

          {/* Room under the last cards so the selection bar never hides them. */}
          {multiSelect ? <div aria-hidden className="h-32 sm:h-28" /> : null}
          {multiSelect ? (
            // Sits above the phone tab bar (hidden from xl up). The actions show
            // once a card is selected; each says how many copies it would change.
            // Phones get two short rows, so the cards stay in view.
            <div
              role="region"
              aria-label="Selection actions"
              className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-h-[45dvh] max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950/95 p-2 text-slate-100 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:left-1/2 sm:w-[min(42rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:p-3 xl:bottom-4 [@media(max-height:500px)]:bottom-[calc(2.75rem+env(safe-area-inset-bottom))] [@media(max-height:500px)]:p-1.5"
            >
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <p className="mr-auto flex shrink-0 items-center gap-1.5 pl-1 text-xs text-slate-300 sm:text-sm">
                  {selectedIds.size === 0 ? (
                    'Tap cards to select them'
                  ) : (
                    <>
                      <strong className="font-mono text-base tabular-nums text-emerald-300">
                        {formatNumber(selectedIds.size)}
                      </strong>
                      <span>
                        <span className="max-sm:hidden">
                          card{selectedIds.size === 1 ? '' : 's'}{' '}
                        </span>
                        selected
                      </span>
                    </>
                  )}
                  {bulkBusy ? (
                    <Loader2
                      className="h-4 w-4 shrink-0 animate-spin text-emerald-300"
                      aria-label="Updating cards"
                    />
                  ) : null}
                </p>
                <button
                  type="button"
                  className="btn-ghost min-h-9 whitespace-nowrap px-2.5 text-xs sm:text-sm"
                  onClick={() =>
                    setSelectedIds(
                      pageSelected ? new Set() : new Set([...selectedIds, ...selectable(cards)]),
                    )
                  }
                  disabled={selectable(cards).length === 0}
                >
                  <ListChecks className="h-4 w-4 max-sm:hidden" aria-hidden />
                  {pageSelected
                    ? 'Deselect page'
                    : duplicatesOnly
                      ? 'Select extras'
                      : 'Select page'}
                </button>
                {filteredCount > cards.length &&
                selectedIds.size < filteredCount &&
                !(duplicatesOnly && filteredCount > BULK_LIMIT) ? (
                  <button
                    type="button"
                    className="btn-ghost min-h-9 whitespace-nowrap px-2.5 text-xs sm:text-sm"
                    onClick={() => void selectAllMatching()}
                    disabled={selectingAll}
                  >
                    {selectingAll ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    {filteredCount > BULK_LIMIT
                      ? `Select first ${formatNumber(BULK_LIMIT)}`
                      : duplicatesOnly
                        ? 'Select all extras'
                        : `Select all ${formatNumber(filteredCount)}`}
                  </button>
                ) : null}
              </div>
              <div
                className={cn(
                  'mt-2 flex-wrap gap-1.5 sm:gap-2 [@media(max-height:500px)]:mt-1',
                  selectedIds.size === 0 ? 'hidden' : 'flex',
                )}
              >
                <SelectionAction
                  icon={<TagPlus className="h-4 w-4" aria-hidden />}
                  label="Add tag"
                  shortLabel="Tag"
                  count={selectedIds.size}
                  busy={bulkBusy}
                  onClick={() => setBulkTagMode('add')}
                />
                <SelectionAction
                  icon={<TagX className="h-4 w-4" aria-hidden />}
                  label="Remove tag"
                  shortLabel="Untag"
                  count={withTags}
                  busy={bulkBusy}
                  onClick={() => setBulkTagMode('remove')}
                />
                <SelectionAction
                  icon={<FavoriteStar filled={false} className="h-4 w-4" />}
                  label="Favorite"
                  count={toFavorite}
                  busy={bulkBusy}
                  onClick={() => void applyBulkFavorite(true)}
                />
                <SelectionAction
                  icon={<StarOff className="h-4 w-4" aria-hidden />}
                  label="Unfavorite"
                  count={toUnfavorite}
                  busy={bulkBusy}
                  onClick={() => void applyBulkFavorite(false)}
                />
                <button
                  type="button"
                  aria-label={`Discard (${formatNumber(discardable)}) for +${formatNumber(discardCoins)} WikiCoins`}
                  className="inline-flex min-h-11 min-w-fit flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-red-600 px-1.5 text-xs font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40"
                  onClick={() => setConfirmBulkDust(true)}
                  disabled={discardable === 0 || bulkBusy}
                >
                  <Trash2 className="h-4 w-4 shrink-0 max-sm:hidden" aria-hidden />
                  Discard<span className="max-sm:hidden"> ({formatNumber(discardable)})</span> +
                  {formatNumber(discardCoins)}
                  <WikicoinIcon className="h-3.5 w-3.5 shrink-0 text-[9px]" />
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : error && data === null ? (
        <LoadError message={error} onRetry={() => load()} />
      ) : data === null ? null : (
        <CollectionEmptyState hasFilters={hasFilters} onClear={clearFilters} />
      )}

      {bulkTagMode ? (
        <BulkTagModal
          mode={bulkTagMode}
          tags={[
            ...(bulkTagMode === 'add'
              ? userTags
              : uniqueTags(selectedCopies.flatMap((copy) => copy.tags ?? []))),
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
                  includes duplicates, regardless of your current filters.
                </>
              ) : (
                'You have no eligible Common cards to discard.'
              )}
            </p>
            <p className="text-sm leading-6 text-ink-muted">
              Favorites, shiny cards, showcase cards, cards your friends want and cards in an
              auction, trade or battle are kept.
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
        <ConfirmDialog
          title="Discard selected cards?"
          cancelLabel="Keep cards"
          confirmLabel={bulkBusy ? 'Discarding…' : 'Discard cards'}
          danger
          busy={bulkBusy}
          onCancel={() => setConfirmBulkDust(false)}
          onConfirm={() => void applyBulkDust()}
        >
          This permanently removes {formatNumber(discardable)} card{' '}
          {discardable === 1 ? 'copy' : 'copies'} and gives you{' '}
          <strong className="text-ink">
            {formatNumber(discardCoins)} WikiCoin{discardCoins === 1 ? '' : 's'}
          </strong>
          .{discardedShinies > 0 ? ` ${formatCount(discardedShinies, 'shiny card')} included.` : ''}
          {lastCopies > 0
            ? ` You own no other copy of ${formatNumber(lastCopies)} of these cards.`
            : ''}
          {selectedIds.size > discardable
            ? ` ${formatNumber(selectedIds.size - discardable)} selected ${selectedIds.size - discardable === 1 ? 'copy is' : 'copies are'} kept: favorites, showcase cards and cards held by an auction, trade or battle.`
            : ''}
        </ConfirmDialog>
      ) : null}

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
          onChanged={() => void reload()}
          neighbours={cardNeighbours(
            stacks.map((stack) => stack.representative),
            (card) => card.userCardId === details.userCardId,
            setDetails,
          )}
        />
      ) : null}
    </div>
  );
}

/**
 * One action of the selection bar. Phones show a short word under the icon;
 * wider screens add how many selected copies the action would change.
 */
function SelectionAction({
  icon,
  label,
  shortLabel = label,
  count,
  busy,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  shortLabel?: string;
  count: number;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`${label} (${formatNumber(count)})`}
      onClick={onClick}
      disabled={count === 0 || busy}
      className="btn-ghost min-h-11 min-w-10 shrink-0 flex-col gap-0.5 whitespace-nowrap px-1 py-1 text-[10px] leading-none sm:px-2.5 sm:text-xs"
    >
      {icon}
      <span className="sm:hidden">{shortLabel}</span>
      <span className="max-sm:hidden">
        {label} ({formatNumber(count)})
      </span>
    </button>
  );
}

/**
 * How many copies of a selected pile are picked. It stops at 1 rather than 0:
 * at 0 it would vanish under the finger, and the next tap would land on the
 * card and select the whole pile again.
 */
function CopyStepper({
  title,
  count,
  total,
  onChange,
}: {
  title: string;
  count: number;
  total: number;
  onChange: (count: number) => void;
}) {
  const buttonClass =
    'flex h-full flex-1 items-center justify-center text-white transition-colors hover:bg-white/15 disabled:opacity-35 disabled:hover:bg-transparent';
  return (
    <div
      role="group"
      aria-label={`Copies of ${title} selected`}
      className="absolute inset-x-1.5 bottom-8 z-30 mx-auto flex h-9 max-w-36 items-center overflow-hidden rounded-lg bg-zinc-950/90 shadow-lg ring-1 ring-white/30"
    >
      <button
        type="button"
        className={buttonClass}
        aria-label={`Select one copy fewer of ${title}`}
        disabled={count <= 1}
        onClick={() => onChange(count - 1)}
      >
        <Minus className="h-4 w-4" aria-hidden />
      </button>
      <span
        aria-live="polite"
        className="shrink-0 font-mono text-xs font-bold tabular-nums text-white"
      >
        {count}/{total}
      </span>
      <button
        type="button"
        className={buttonClass}
        aria-label={`Select one copy more of ${title}`}
        disabled={count >= total}
        onClick={() => onChange(count + 1)}
      >
        <Plus className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

function CollectionEmptyState({
  hasFilters,
  onClear,
}: {
  hasFilters: boolean;
  onClear: () => void;
}) {
  // With no filters and a non-zero total the grid would not be empty, so this
  // branch is only reachable when the filters exclude everything.
  if (hasFilters) {
    return (
      <EmptyState
        title="Nothing matches those filters"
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
      icon={<BookMarked className="h-9 w-9 text-ink-muted" aria-hidden />}
      title="Your collection is empty"
      description="Free packs refill over time."
      action={
        <Link href="/pack" className="btn-primary mt-1">
          <Sparkles className="h-4 w-4" aria-hidden />
          Open your free packs
        </Link>
      }
    />
  );
}

/** The copies a star can protect: not the ones an auction, trade or battle holds. */
function starrable(copies: CollectionCard[]): CollectionCard[] {
  const free = copies.filter(
    (copy) => !copy.inAuction && (!copy.lockReason || copy.lockReason === 'Favorite'),
  );
  return free.length > 0 ? free : copies;
}

/** How long a star waits for the one before it on the same pile. */
const STAR_WAIT_MS = 10_000;

function pileKey(card: CollectionCard): string {
  return `${card.id}:${card.variant.isShiny}`;
}

/** Copies of this pile that further pages hold. */
function hiddenCopies(copies: CollectionCard[]): number {
  return Math.max(0, (copies[0]?.pileCount ?? 0) - copies.length);
}

/**
 * Filled only when no copy is left without a star. With `wholePile` that
 * includes the copies further pages hold.
 */
function isStackFavorite(
  copies: CollectionCard[],
  wholePile: boolean,
  unstarrable: ReadonlyMap<string, number>,
): boolean {
  if (!starrable(copies).every((copy) => copy.isFavorite)) return false;
  if (!wholePile || hiddenCopies(copies) === 0) return true;
  const here = copies.filter((copy) => copy.isFavorite || copy.inAuction).length;
  const held = copies[0] ? (unstarrable.get(pileKey(copies[0])) ?? 0) : 0;
  return (copies[0]?.pileProtected ?? 0) + held - here >= hiddenCopies(copies);
}

/** One request takes 500 copies at most; a larger selection goes in several. */
async function manageInBatches(input: { action: string; ids: string[]; tag?: string }) {
  const total = { updated: 0, skipped: 0, coins: 0, coinsCredited: 0 };
  for (let start = 0; start < input.ids.length; start += BULK_LIMIT) {
    const part = await manageCollection({
      ...input,
      ids: input.ids.slice(start, start + BULK_LIMIT),
    });
    total.updated += part.updated;
    total.skipped += part.skipped;
    total.coinsCredited += part.coinsCredited;
    total.coins = part.coins;
  }
  return total;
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
  const panel = useRef<HTMLDivElement>(null);
  useDialogControls(panel, onClose);
  const [value, setValue] = useState(mode === 'add' ? '' : (tags[0] ?? ''));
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
        ref={panel}
        tabIndex={-1}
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
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          ) : (
            <SelectMenu
              autoFocus
              label="Tag to remove"
              value={value}
              onChange={setValue}
              disabled={tags.length === 0}
              options={tags.map((tag) => ({ value: tag, label: stripTagHashes(tag) }))}
            />
          )}
          {mode === 'remove' && tags.length === 0 ? (
            <p className="text-xs text-ink-muted">The selected cards have no tags to remove.</p>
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
  showLabel = false,
  active = false,
  align,
  children,
}: {
  label: string;
  summary: string;
  /** Draws "Sort: Rarity" where the choice alone could read as another filter. */
  showLabel?: boolean;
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
        if (event.key !== 'Escape') return;
        setOpen(false);
        ref.current?.querySelector('button')?.focus();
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
        <span className="min-w-0 truncate">{showLabel ? `${label}: ${summary}` : summary}</span>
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
