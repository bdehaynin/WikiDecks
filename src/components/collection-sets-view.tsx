'use client';

/**
 * components/collection-sets-view.tsx
 * ---------------------------------------------------------------------------
 * Category collections: one row per category with a progress bar, a
 * owned/total counter and the coin reward claim. Clicking a row opens a
 * popup card grid of every member in that category, ordered owned first,
 * then rarest-to-commonest, then alphabetically. Full-source totals also
 * include set members that are not playable yet.
 *
 * `scope` controls which categories the top list shows:
 * `'started'` (the Collection page) keeps only categories with at least one
 * owned card - the player's own, in-progress sets. `'all'` (the Catalog
 * page) lists every category in the game, started or not, so it doubles as
 * a browsable index of what exists to collect, and visitors may browse it
 * without progress. Theme, size, progress and sort filters live in the
 * address. A set shows how many cards are left until it is complete, then a
 * Claim button; the player's balance refreshes from the server's figure on
 * success.
 */

import { wikipediaArticleUrl } from '@/lib/card-details';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  ArrowUpDown,
  Award,
  Check,
  Gavel,
  Heart,
  HeartOff,
  Layers,
  Loader2,
  LogIn,
  Search,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-react';

import {
  claimSetReward,
  discoverCard,
  errorMessage,
  getCard,
  listCollectionSetCards,
  listCollectionSets,
  toDisplayCard,
  unwantWishlistBulk,
  wantCollectionMissingCards,
  type SetCardView,
  type CollectionSetView,
} from '@/lib/api-client';
import { matchesBlockedWords } from '@/lib/content-preferences';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import {
  ALBUM_MILESTONES,
  albumMilestoneLine,
  countAlbumSlots,
  filterAlbumSlots,
  type AlbumFilter,
} from '@/lib/album';
import {
  countActiveSetFilters,
  DEFAULT_SET_FILTERS,
  filterAndSortSets,
  parseSetFilters,
  PROGRESS_SORTS,
  SET_PROGRESS,
  SET_PROGRESS_LABELS,
  SET_SIZES,
  SET_SORT_LABELS,
  SET_SORTS,
  setThemes,
  writeSetFilters,
  type SetFilterState,
  type SetProgress,
  type SetSize,
  type SetSort,
} from '@/lib/collection-set-filters';
import { formatNumber, formatProgressPercent, formatWikicoins } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { cn } from '@/lib/cn';
import { rarityRank, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { cardNeighbours } from '@/lib/card-neighbours';
import type { DisplayCard } from '@/lib/card-types';

import { SECTION_TABS, sectionTab } from './section-tabs';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { claimOrigin, flyCoins } from './coin-flight';
import { WikiCard } from './wiki-card';
import {
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  CardGridLoading,
  useCardGridSize,
  type CardGridSize,
} from './card-grid-size';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { ModalShell } from './modal-shell';
import { SelectMenu } from './select-menu';
import { ConfirmDialog } from './confirm-dialog';
import { RarityFilters } from './rarity-filters';
import { onWindowEntry } from './use-back-to-close';
import { CardDetailsModal } from './cards/card-details-modal';

function wikipediaUrl(wikiTitle: string): string {
  return wikipediaArticleUrl(wikiTitle);
}

/** The best answers to a search; otherwise owned first, then what a friend has, then what is at auction, then rarest to commonest, then by title. */
function sortSetCards(cards: SetCardView[]): SetCardView[] {
  return [...cards].sort((a, b) => {
    if (a.matchRank !== undefined && b.matchRank !== undefined) return a.matchRank - b.matchRank;
    if (a.owned !== b.owned) return a.owned ? -1 : 1;
    if (a.friendHas !== b.friendHas) return a.friendHas ? -1 : 1;
    if (a.atAuction !== b.atAuction) return a.atAuction ? -1 : 1;
    const rarityDelta =
      (b.rarity ? rarityRank(b.rarity) : -1) - (a.rarity ? rarityRank(a.rarity) : -1);
    if (rarityDelta !== 0) return rarityDelta;
    return a.displayTitle.localeCompare(b.displayTitle);
  });
}

/** Above this many cards, "Wishlist N missing" asks before adding them all. */
const WISHLIST_CONFIRM_ABOVE = 50;

export function CollectionSetsView({ scope = 'all' }: { scope?: 'started' | 'all' }) {
  const { data: session, status } = useSession();
  const { setCoins, isPro } = usePlayer();
  const { notify } = useToast();

  const [sets, setSets] = useState<CollectionSetView[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [filters, setFilters] = useState<SetFilterState>(DEFAULT_SET_FILTERS);
  const [filtersRead, setFiltersRead] = useState(false);
  const signedIn = Boolean(session?.user);
  // Visitors may browse every collection; their own sets need an account.
  const guestAllowed = scope === 'all';
  const [wishlisting, setWishlisting] = useState<string | null>(null);
  const [confirmWishlist, setConfirmWishlist] = useState<{
    category: string;
    missing: number;
  } | null>(null);
  const [open, setOpen] = useState<CollectionSetView | null>(null);

  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setSets((await listCollectionSets()).sets);
      setLoadError(null);
    } catch (cause) {
      setLoadError(errorMessage(cause, 'Could not load collection sets.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated' || (status === 'unauthenticated' && guestAllowed)) {
      void refresh();
    }
  }, [status, guestAllowed, refresh]);

  // Filters live in the address so a reload or a shared link keeps them.
  // Read once after mount (the server render has no window), then write
  // with replaceState so typing doesn't stack history entries.
  useEffect(() => {
    setFilters(parseSetFilters(new URLSearchParams(window.location.search)));
    setFiltersRead(true);
  }, []);

  useEffect(() => {
    if (!filtersRead) return;
    const url = new URL(window.location.href);
    const next = writeSetFilters(url.searchParams, filters).toString();
    if (next === url.searchParams.toString()) return;
    url.search = next;
    window.history.replaceState(window.history.state, '', url);
  }, [filters, filtersRead]);

  function updateFilters(patch: Partial<SetFilterState>) {
    setFilters((current) => ({ ...current, ...patch }));
  }

  // A selected collection is addressable so players can bookmark or share it.
  // The category data is loaded asynchronously, so resolve the URL after each
  // list refresh and keep browser back/forward in sync with the popup.
  useEffect(() => {
    const setAskedByUrl = () => {
      const url = new URL(window.location.href);
      const category = url.searchParams.get('category');
      const asked = category ? (sets.find((set) => set.category === category) ?? null) : null;
      if (asked && !onWindowEntry()) {
        // Opened from a link: the address moves to the window's own entry (see
        // below), or Back after closing the window would open it again.
        url.searchParams.delete('category');
        window.history.replaceState(window.history.state, '', url);
      }
      return asked;
    };
    // A fresh list only ever opens a set. Closing on it would undo a tap made
    // the moment the list appeared; Back and Forward do close.
    const asked = setAskedByUrl();
    if (asked) setOpen(asked);
    const onPopState = () => setOpen(setAskedByUrl());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [sets]);

  // Keep the popup's own data in sync with whichever set is open, since
  // `sets` refreshes after a claim and the popup should reflect that too.
  useEffect(() => {
    if (!open) return;
    const latest = sets.find((set) => set.category === open.category);
    if (latest && latest !== open) setOpen(latest);
  }, [sets, open]);

  async function claim(category: string) {
    setClaiming(category);
    // The set's window, when open, covers the list: coins leave from its button.
    const origin = claimOrigin(`set-window:${category}`) ?? claimOrigin(`set:${category}`);
    try {
      const result = await claimSetReward(category);
      setCoins(result.coins);
      flyCoins(origin);
      notify(
        `Set complete: +${formatWikicoins(result.reward)} and the “${result.rewardTitle}” title.`,
        'success',
      );
      await refresh();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not claim the reward.'));
    } finally {
      setClaiming(null);
    }
  }

  function setWishlisted(category: string, wishlisted: number) {
    setSets((current) =>
      current.map((set) => (set.category === category ? { ...set, wishlisted } : set)),
    );
  }

  async function addMissingToWishlist(category: string, missing: number, confirmed = false) {
    // A big set can add hundreds of cards in one tap, so ask first past a
    // handful. The same row can take them all off again.
    if (!confirmed && missing > WISHLIST_CONFIRM_ABOVE) {
      setConfirmWishlist({ category, missing });
      return;
    }
    setConfirmWishlist(null);
    setWishlisting(category);
    try {
      const { added } = await wantCollectionMissingCards(category);
      const set = sets.find((entry) => entry.category === category);
      if (set) setWishlisted(category, set.wishlisted + added);
      notify(
        added > 0
          ? `${formatNumber(added)} missing card${added === 1 ? '' : 's'} added to your wishlist.`
          : 'All missing cards are already on your wishlist.',
        'success',
        { label: 'View wishlist', href: '/collection/wishlist' },
      );
    } catch (cause) {
      notify(errorMessage(cause, 'Could not update your wishlist.'), 'error');
    } finally {
      setWishlisting(null);
    }
  }

  async function removeSetFromWishlist(category: string) {
    setWishlisting(category);
    try {
      const { removed } = await unwantWishlistBulk({ category });
      setWishlisted(category, 0);
      notify(
        `${formatNumber(removed)} card${removed === 1 ? '' : 's'} removed from your wishlist.`,
        'success',
      );
    } catch (cause) {
      notify(errorMessage(cause, 'Could not update your wishlist.'), 'error');
    } finally {
      setWishlisting(null);
    }
  }

  function openSet(set: CollectionSetView) {
    setOpen(set);
  }

  // The window's own history entry (see `useBackToClose`) carries the address
  // of the open set, so Back closes the set and leaves the list as it was.
  const openCategory = open?.category ?? null;
  useEffect(() => {
    if (!openCategory) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('category') === openCategory) return;
    url.searchParams.set('category', openCategory);
    window.history.replaceState(window.history.state, '', url);
  }, [openCategory]);

  function closeSet() {
    setOpen(null);
    const url = new URL(window.location.href);
    if (!url.searchParams.has('category')) return;
    url.searchParams.delete('category');
    window.history.replaceState(window.history.state, '', url);
  }

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!session?.user && !guestAllowed) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <Layers className="h-10 w-10 text-ink-muted" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to see collection sets</h2>
        </div>
        <Link href="/login?callbackUrl=/collection/sets" className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Loading sets</span>
      </div>
    );
  }

  const started = sets.filter((set) => set.owned > 0);
  // A first set card can take many packs: until then, every set is here to choose from.
  const noneStarted = scope === 'started' && started.length === 0;
  const scoped = scope === 'started' && !noneStarted ? started : sets;

  if (sets.length === 0 && loadError) return <LoadError message={loadError} onRetry={refresh} />;

  if (sets.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="h-9 w-9 text-ink-muted" aria-hidden />}
        title="No sets yet"
      />
    );
  }

  const visibleSets = filterAndSortSets(scoped, filters, { signedIn });
  const activeFilters = countActiveSetFilters(signedIn ? filters : { ...filters, progress: null });

  return (
    <div className="space-y-4">
      {noneStarted ? (
        <p className="panel flex items-center gap-3 px-4 py-3 text-sm text-ink-muted">
          <Layers className="h-5 w-5 shrink-0 text-ink-accent" aria-hidden />
          No sets started yet
        </p>
      ) : null}
      <SetFilterBar
        filters={filters}
        themes={setThemes(scoped)}
        signedIn={signedIn}
        scope={noneStarted ? 'all' : scope}
        shown={visibleSets.length}
        total={scoped.length}
        active={activeFilters}
        onChange={updateFilters}
        onClear={() => setFilters((current) => ({ ...DEFAULT_SET_FILTERS, sort: current.sort }))}
      />

      {!signedIn ? (
        <p className="panel flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm text-ink-muted">
          <span>Sign in to track your progress and claim set rewards.</span>
          <Link
            href="/login?callbackUrl=/catalog/sets"
            className="btn-primary !px-3 !py-1.5 text-xs"
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden />
            Sign in
          </Link>
        </p>
      ) : null}

      {visibleSets.length === 0 ? (
        <EmptyState
          icon={<Search className="h-9 w-9 text-ink-muted" aria-hidden />}
          title="No matching sets"
          description="Try another name, or clear the filters."
        />
      ) : null}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visibleSets.map((set) => {
          const missing = Math.max(set.total - set.owned, 0);
          return (
            <li
              key={set.category}
              className={cn(
                'panel relative flex flex-col gap-3 overflow-hidden p-4',
                set.complete && !set.claimed && 'ring-2 ring-amber-400/70',
              )}
            >
              <button
                type="button"
                onClick={() => openSet(set)}
                className="group block w-full text-left"
                aria-haspopup="dialog"
                aria-label={
                  signedIn
                    ? `${set.category}: view ${formatNumber(set.owned)} of ${formatNumber(set.total)} cards, ${formatProgressPercent(set.owned, set.percent)} complete`
                    : `${set.category}: view its ${formatNumber(set.total)} cards`
                }
              >
                <SetCover covers={set.covers ?? []} />
                <div className="flex items-start justify-between gap-2">
                  <h2 className="line-clamp-2 min-w-0 flex-1 text-base font-semibold text-ink transition-colors group-hover:text-ink-accent">
                    {set.category}
                  </h2>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-400/10 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-amber-700 ring-1 ring-inset ring-amber-400/30 dark:text-amber-300">
                    <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                    {formatNumber(set.reward)}
                  </span>
                </div>
                <span className="mt-1 flex flex-wrap gap-1">
                  {set.theme ? (
                    <span className="inline-flex rounded-full bg-blue-500/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-blue-700 dark:text-blue-300">
                      {set.theme}
                    </span>
                  ) : null}
                </span>
                {set.description ? (
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">{set.description}</p>
                ) : null}
                {set.rewardTitle ? (
                  <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                    Title reward: {set.rewardTitle}
                  </p>
                ) : null}
                {signedIn ? (
                  <>
                    <p className="mt-2 font-mono text-xs tabular-nums text-ink-muted">
                      {formatNumber(set.owned)} / {formatNumber(set.total)} cards ·{' '}
                      {formatProgressPercent(set.owned, set.percent)}
                    </p>
                    <AlbumProgressBar
                      className="mt-2"
                      percent={set.percent}
                      complete={set.complete}
                      label={`${set.category}: ${formatNumber(set.owned)} of ${formatNumber(set.total)} collected`}
                    />
                  </>
                ) : (
                  <p className="mt-2 font-mono text-xs tabular-nums text-ink-muted">
                    View {formatNumber(set.total)} cards
                  </p>
                )}
              </button>
              {set.complete ? (
                <CompleteStamp claimed={set.claimed} onCover={Boolean(set.covers?.length)} />
              ) : null}

              {signedIn ? (
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  {set.claimed ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-500/30 dark:text-emerald-300">
                      <Check className="h-3.5 w-3.5" aria-hidden />
                      Claimed
                    </span>
                  ) : !set.complete ? null : (
                    <ClaimSetButton
                      set={set}
                      origin={`set:${set.category}`}
                      claiming={claiming}
                      onClaim={(category) => void claim(category)}
                    />
                  )}
                  {missing > set.wishlisted ? (
                    <button
                      type="button"
                      onClick={() =>
                        void addMissingToWishlist(set.category, missing - set.wishlisted)
                      }
                      disabled={wishlisting !== null}
                      className="btn-ghost !px-3 !py-1.5 text-xs"
                    >
                      {wishlisting === set.category ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Heart className="h-3.5 w-3.5" aria-hidden />
                      )}
                      Wishlist {formatNumber(missing - set.wishlisted)} missing
                    </button>
                  ) : null}
                  {set.wishlisted > 0 ? (
                    <button
                      type="button"
                      aria-label={`Remove ${formatNumber(set.wishlisted)} from wishlist`}
                      onClick={() => void removeSetFromWishlist(set.category)}
                      disabled={wishlisting !== null}
                      className="btn-ghost !px-3 !py-1.5 text-xs"
                    >
                      <HeartOff className="h-3.5 w-3.5" aria-hidden />
                      Remove {formatNumber(set.wishlisted)}
                      {/* Alone, without the wishlist button beside it, it needs its object. */}
                      {missing > set.wishlisted ? null : ' from wishlist'}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {open ? (
        <SetCardsPopup
          set={open}
          signedIn={signedIn}
          isPro={isPro}
          claiming={claiming}
          onClaim={(category) => void claim(category)}
          onClose={closeSet}
          onDiscovered={() => void refresh()}
        />
      ) : null}

      {confirmWishlist ? (
        <ConfirmDialog
          title={`Add “${confirmWishlist.category}” to your wishlist?`}
          confirmLabel={`Add ${formatNumber(confirmWishlist.missing)} card${confirmWishlist.missing === 1 ? '' : 's'}`}
          onConfirm={() =>
            void addMissingToWishlist(confirmWishlist.category, confirmWishlist.missing, true)
          }
          onCancel={() => setConfirmWishlist(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * Checklist popup for one category: every card, owned ones in colour, the
 * rest silhouetted. One answer holds nearly every set whole, so the
 * owned-first sort is not limited to the best known cards.
 */
function SetCardsPopup({
  set,
  signedIn,
  isPro,
  claiming,
  onClaim,
  onClose,
  onDiscovered,
}: {
  set: CollectionSetView;
  signedIn: boolean;
  isPro: boolean;
  claiming: string | null;
  onClaim: (category: string) => void;
  onClose: () => void;
  onDiscovered: () => void;
}) {
  const [cards, setCards] = useState<SetCardView[]>([]);
  const [gridSize, setGridSize] = useCardGridSize();
  const [cursor, setCursor] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText);
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [slotFilter, setSlotFilter] = useState<AlbumFilter>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [discovering, setDiscovering] = useState<Set<string>>(new Set());
  const discoveringRef = useRef(new Set<string>());
  const [details, setDetails] = useState<DisplayCard | null>(null);
  const [guestCard, setGuestCard] = useState<SetCardView | null>(null);
  const [marketSearchHref, setMarketSearchHref] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const load = useCallback(
    async (nextCursor: string | null, append: boolean, preserveCards = false) => {
      const version = ++requestVersion.current;
      if (append) setIsLoadingMore(true);
      else if (!preserveCards) setIsLoading(true);
      if (!preserveCards) setError(null);
      try {
        const page = await listCollectionSetCards({
          category: set.category,
          search,
          rarity,
          cursor: nextCursor,
        });
        if (requestVersion.current !== version) return;
        setCards((current) => (append ? [...current, ...page.cards] : page.cards));
        setCursor(page.nextCursor);
      } catch (cause) {
        if (requestVersion.current === version)
          setError(errorMessage(cause, 'Could not load these cards. Please try again.'));
      } finally {
        if (requestVersion.current === version) {
          // Also after a quiet refresh: it may have taken over from a read that was showing.
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [set.category, search, rarity],
  );
  // Fetching a card takes seconds: by then the player may have changed the filters.
  const latestLoad = useRef(load);
  latestLoad.current = load;

  useEffect(() => {
    void load(null, false);
    // Re-run whenever the category, search or rarity filter changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set.category, search, rarity]);

  const sorted = sortSetCards(cards);
  const slotCounts = countAlbumSlots(sorted);
  const visible = filterAlbumSlots(sorted, set.complete ? 'all' : slotFilter);

  async function openCard(card: SetCardView) {
    // Creating a card needs an account; looking at one that exists does not.
    if (!signedIn && !card.playable) {
      setGuestCard(card);
      return;
    }
    if (discoveringRef.current.has(card.wikiTitle)) return;
    discoveringRef.current.add(card.wikiTitle);
    setDiscovering(new Set(discoveringRef.current));
    setError(null);
    try {
      setDetails(
        signedIn
          ? toDisplayCard((await discoverCard(card.wikiTitle)).card)
          : (await getCard(card.cardId)).card,
      );
      setMarketSearchHref(
        card.owned || !signedIn
          ? null
          : `/auctions?${new URLSearchParams({ q: card.displayTitle })}`,
      );
      if (!card.playable) {
        // Refresh discovered state in the background so other cards remain
        // usable while the collection is being updated.
        void latestLoad.current(null, false, true);
        onDiscovered();
      }
    } catch (cause) {
      setError(errorMessage(cause, `Could not open ${card.displayTitle}. Please try again.`));
    } finally {
      discoveringRef.current.delete(card.wikiTitle);
      setDiscovering(new Set(discoveringRef.current));
    }
  }

  return (
    <ModalShell title={set.category} onClose={onClose} wide className="max-w-6xl">
      <div className="space-y-3">
        {set.description ? (
          <p className="max-w-3xl text-sm leading-relaxed text-ink-secondary">{set.description}</p>
        ) : null}
        {signedIn ? (
          <div className="flex items-center gap-4">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <p className="font-mono text-xs tabular-nums text-ink-muted">
                  {set.owned} / {set.total} collected ·{' '}
                  {formatProgressPercent(set.owned, set.percent)}
                </p>
                <p className="inline-flex items-center gap-1 text-xs font-medium text-ink-secondary">
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" aria-hidden />
                  {albumMilestoneLine(set.owned, set.total)}
                </p>
              </div>
              <AlbumProgressBar
                percent={set.percent}
                complete={set.complete}
                label={`${set.category}: ${formatNumber(set.owned)} of ${formatNumber(set.total)} collected`}
              />
            </div>
            {set.complete && !set.claimed ? (
              <ClaimSetButton
                set={set}
                origin={`set-window:${set.category}`}
                claiming={claiming}
                onClaim={onClaim}
              />
            ) : null}
          </div>
        ) : (
          <p className="font-mono text-xs tabular-nums text-ink-muted">
            {formatNumber(set.total)} cards · {set.theme ? `${set.theme} · ` : ''}
            {set.difficultyTier}
          </p>
        )}
        {/* Phones: the card size sits beside the search rather than on its own line. */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative block min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <input
              type="search"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder="Find a card…"
              aria-label="Search this set"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-9 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </label>
          {/* A finished set has nothing missing to filter by. */}
          {signedIn && !set.complete ? (
            <AlbumFilterChips value={slotFilter} counts={slotCounts} onChange={setSlotFilter} />
          ) : null}
          <div className="order-last w-full">
            <RarityFilters
              selected={new Set(rarity ? [rarity] : [])}
              onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
              onClear={() => setRarity(null)}
              label="Filter this set by rarity"
              shortOnPhones
            />
          </div>
          <div className="ml-auto">
            <CardGridSizeControl size={gridSize} onChange={setGridSize} />
          </div>
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
          >
            {error}{' '}
            <button
              type="button"
              className="font-semibold underline"
              onClick={() => void load(null, false)}
            >
              Try again
            </button>
          </p>
        ) : null}

        {isLoading ? (
          <div className="max-h-[60vh] overflow-hidden p-1">
            <CardGridLoading size={gridSize} label="Loading cards…" />
          </div>
        ) : visible.length > 0 ? (
          <ul className={cardGridClassName(gridSize, 'max-h-[60vh] overflow-y-auto p-1')}>
            {visible.map((card) => (
              <li key={card.cardId} className="min-w-0">
                <CollectionSetCard
                  card={card}
                  // On a finished set, "Owned" would repeat on every card.
                  guest={!signedIn || set.complete}
                  gridSize={gridSize}
                  busy={discovering.has(card.wikiTitle)}
                  onSelect={() => void openCard(card)}
                />
              </li>
            ))}
          </ul>
        ) : error ? null : (
          <p className="rounded-lg bg-surface-sunken p-3 text-sm text-ink-muted">
            {sorted.length > 0 && slotFilter === 'missing'
              ? 'Nothing missing here.'
              : sorted.length > 0 && slotFilter === 'owned'
                ? 'No cards from this set yet.'
                : 'No cards match these filters.'}
          </p>
        )}
        {cursor ? (
          <button
            type="button"
            onClick={() => void load(cursor, true)}
            disabled={isLoadingMore}
            className="btn-ghost !px-3 !py-1.5 text-xs"
          >
            {isLoadingMore ? 'Loading…' : 'Load more cards'}
          </button>
        ) : null}
      </div>
      {details ? (
        <CardDetailsModal
          card={details}
          portal
          owner={null}
          isPro={isPro}
          onClose={() => setDetails(null)}
          onChanged={() => void load(null, false)}
          marketSearchHref={marketSearchHref}
          neighbours={cardNeighbours(
            visible.filter((card) => card.playable),
            (card) => card.wikiTitle === details.wikiTitle,
            (card) => void openCard(card),
          )}
        />
      ) : null}
      {guestCard ? (
        <ModalShell title={guestCard.displayTitle} onClose={() => setGuestCard(null)}>
          <div className="space-y-4 p-5">
            {guestCard.rarityLabel ? (
              <p className="text-sm font-semibold text-ink-secondary">{guestCard.rarityLabel}</p>
            ) : null}
            <p className="text-sm text-ink-muted">
              Sign in to load the full card and add it to your wishlist.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link href="/login?callbackUrl=/catalog/sets" className="btn-primary">
                <LogIn className="h-4 w-4" aria-hidden />
                Sign in
              </Link>
              <a
                className="btn-ghost text-ink-accent"
                href={wikipediaUrl(guestCard.wikiTitle)}
                target="_blank"
                rel="noopener noreferrer"
              >
                View article on Wikipedia →
              </a>
            </div>
          </div>
        </ModalShell>
      ) : null}
    </ModalShell>
  );
}

/** Shares catalog faces; unknown profiles keep a neutral frame until opened. */
export function CollectionSetCard({
  card,
  guest = false,
  gridSize = 'medium',
  busy = false,
  onSelect,
}: {
  card: SetCardView;
  /** For visitors and finished sets: plain cards, with no Owned / Missing tag. */
  guest?: boolean;
  gridSize?: CardGridSize;
  busy?: boolean;
  onSelect: () => void;
}) {
  return (
    <div className="group relative" aria-busy={busy} data-owned={card.owned || undefined}>
      {card.playable && card.rarity ? (
        <div
          className={cn(
            !card.owned &&
              !guest &&
              'opacity-60 grayscale transition duration-300 group-focus-within:opacity-90 group-focus-within:grayscale-0 group-hover:opacity-90 group-hover:grayscale-0',
          )}
        >
          <WikiCard
            card={{
              id: card.cardId,
              wikiTitle: card.wikiTitle,
              displayTitle: card.displayTitle,
              imageUrl: card.imageUrl,
              snippet: card.snippet ?? '',
              rarity: card.rarity,
              rarityLabel: RARITY_LABELS[card.rarity],
              raritySlug: RARITY_SLUGS[card.rarity],
              atk: card.atk,
              def: card.def,
              power: card.power,
              pageviews: 0,
              categories: [],
              pageUrl: wikipediaUrl(card.wikiTitle),
              isFavorite: false,
              acquiredAt: null,
              degraded: [],
              isSensitive: card.isSensitive ?? false,
            }}
            onSelect={onSelect}
            size={cardContentSize(gridSize)}
            gridDensity={gridSize}
            action={
              guest ? undefined : card.owned ? (
                // Full colour already says it.
                <span className="sr-only">Owned</span>
              ) : card.friendHas ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-sky-300 px-1.5 py-0.5 text-[10px] font-semibold text-slate-950">
                  <Users className="h-3 w-3" aria-hidden />
                  <span>
                    Friend<span className="max-sm:sr-only"> has it</span>
                  </span>
                </span>
              ) : card.atAuction ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-slate-950">
                  <Gavel className="h-3 w-3" aria-hidden />
                  At auction
                </span>
              ) : (
                <span className="rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-slate-100">
                  Missing
                </span>
              )
            }
          />
        </div>
      ) : (
        <button
          type="button"
          aria-label={`View details for ${card.displayTitle}`}
          onClick={onSelect}
          disabled={busy}
          style={{ containerType: 'inline-size' }}
          className="relative flex aspect-[5/7] w-full flex-col overflow-hidden rounded-2xl border-2 border-slate-500/50 bg-gradient-to-br from-slate-700 via-slate-800 to-slate-950 text-left shadow-card transition-transform hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          <span
            aria-hidden="true"
            className="flex h-[45%] shrink-0 items-center justify-center bg-black/15 text-slate-400/50"
          >
            <Layers className="size-[30cqw] sm:size-12" strokeWidth={1} />
          </span>
          <span className="flex flex-1 items-start justify-center px-[4cqw] pt-[4cqw] sm:px-3 sm:pt-3">
            <span
              className={cn(
                'break-words text-center font-semibold leading-snug text-slate-100',
                gridSize === 'small'
                  ? 'text-[clamp(6px,8cqw,12px)] sm:text-xs'
                  : gridSize === 'large'
                    ? 'text-[clamp(6px,8cqw,16px)] sm:text-base'
                    : 'text-[clamp(6px,8cqw,14px)] sm:text-sm',
              )}
            >
              {card.displayTitle}
            </span>
          </span>
        </button>
      )}
      {busy ? (
        <span
          role="status"
          aria-label={`Opening ${card.displayTitle}`}
          className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl bg-black/35"
        >
          <Loader2 aria-hidden="true" className="size-7 animate-spin text-white" />
        </span>
      ) : null}
    </div>
  );
}

/** Search, then Theme / Size / Progress / Sort, then what is showing. */
function SetFilterBar({
  filters,
  themes,
  signedIn,
  scope,
  shown,
  total,
  active,
  onChange,
  onClear,
}: {
  filters: SetFilterState;
  themes: string[];
  signedIn: boolean;
  scope: 'started' | 'all';
  shown: number;
  total: number;
  active: number;
  onChange: (patch: Partial<SetFilterState>) => void;
  onClear: () => void;
}) {
  // The Collection page only lists started sets, so "Not started" is empty there.
  const progressOptions = SET_PROGRESS.filter(
    (value) => scope === 'all' || value !== 'not-started',
  );
  const sortOptions = SET_SORTS.filter((value) => signedIn || !PROGRESS_SORTS.includes(value));
  const sortValue = sortOptions.includes(filters.sort) ? filters.sort : 'recommended';
  // Phones show the search alone; the menus open on demand. A chosen menu
  // filter or sort keeps them open so its value is never hidden.
  const menuFilters = [filters.theme, filters.size, filters.progress].filter(Boolean).length;
  const [menusOpen, setMenusOpen] = useState(
    () => menuFilters > 0 || filters.sort !== 'recommended',
  );
  return (
    <div className="space-y-2">
      <div className="panel space-y-3 p-4 lg:flex lg:items-center lg:gap-2 lg:space-y-0">
        <div className="flex min-w-0 items-center gap-2 lg:flex-1">
          <label className="relative block min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <input
              type="search"
              value={filters.search}
              onChange={(event) => onChange({ search: event.target.value })}
              placeholder="Search sets…"
              aria-label="Search sets"
              className="w-full rounded-xl border border-surface-border bg-surface-sunken py-2.5 pl-9 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </label>
          <button
            type="button"
            onClick={() => setMenusOpen((open) => !open)}
            aria-expanded={menusOpen}
            aria-controls="set-filter-menus"
            className="btn-ghost min-h-10 shrink-0 px-3 text-sm sm:hidden"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden />
            {menusOpen ? 'Hide' : 'Filters'}
            {!menusOpen && menuFilters > 0 ? (
              <span className="rounded-full bg-blue-500 px-1.5 font-mono text-[11px] font-bold tabular-nums text-white">
                {menuFilters}
              </span>
            ) : null}
          </button>
        </div>
        <div
          id="set-filter-menus"
          className={cn(
            'grid grid-cols-2 gap-2 lg:w-[70%]',
            signedIn ? 'sm:grid-cols-4' : 'sm:grid-cols-3',
            !menusOpen && 'max-sm:hidden',
          )}
        >
          <SelectMenu
            label="Theme"
            value={filters.theme ?? ''}
            onChange={(next) => onChange({ theme: next || null })}
            options={[
              { value: '', label: 'All themes' },
              ...themes.map((theme) => ({ value: theme, label: theme })),
            ]}
          />
          <SelectMenu<SetSize | ''>
            label="Size"
            value={filters.size ?? ''}
            onChange={(next) => onChange({ size: next || null })}
            options={[
              { value: '', label: 'All sizes' },
              ...SET_SIZES.map((size) => ({
                value: size,
                // "Apex" is our own word for the largest sets.
                label: size === 'Apex' ? 'Very large' : size,
              })),
            ]}
          />
          {signedIn ? (
            <SelectMenu<SetProgress | ''>
              label="Progress"
              value={filters.progress ?? ''}
              onChange={(next) => onChange({ progress: next || null })}
              className="col-span-2 sm:col-span-1"
              options={[
                { value: '', label: 'Any progress' },
                ...progressOptions.map((value) => ({
                  value,
                  label: SET_PROGRESS_LABELS[value],
                })),
              ]}
            />
          ) : null}
          <SelectMenu<SetSort>
            label="Sort sets"
            value={sortValue}
            onChange={(next) => onChange({ sort: next })}
            icon={ArrowUpDown}
            className="col-span-2 sm:col-span-1"
            options={sortOptions.map((value) => ({ value, label: SET_SORT_LABELS[value] }))}
          />
        </div>
      </div>
      <p
        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-ink-muted"
        aria-live="polite"
      >
        <span className="font-mono tabular-nums">
          {shown === total
            ? `${formatNumber(total)} set${total === 1 ? '' : 's'}`
            : `${formatNumber(shown)} of ${formatNumber(total)} sets`}
        </span>
        {active > 0 ? (
          <button
            type="button"
            onClick={onClear}
            className="font-medium text-blue-600 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300"
          >
            Clear filters
          </button>
        ) : null}
      </p>
    </div>
  );
}

/** Progress bar with faint ticks at each album milestone. */
function AlbumProgressBar({
  percent,
  complete,
  label,
  className,
}: {
  percent: number;
  complete: boolean;
  label: string;
  className?: string;
}) {
  return (
    <div
      className={cn('relative h-2.5 overflow-hidden rounded-full bg-surface-sunken', className)}
      role="img"
      aria-label={label}
    >
      <div
        className={cn(
          'h-full rounded-full transition-all',
          complete
            ? 'bg-gradient-to-r from-emerald-500 to-blue-500'
            : 'bg-gradient-to-r from-blue-500 to-violet-500',
        )}
        style={{ width: `${percent}%` }}
      />
      {ALBUM_MILESTONES.filter((mark) => mark < 100).map((mark) => (
        <span
          key={mark}
          aria-hidden="true"
          className={cn(
            'absolute inset-y-0 w-px',
            percent >= mark ? 'bg-white/60' : 'bg-slate-400/40',
          )}
          style={{ left: `${mark}%` }}
        />
      ))}
    </div>
  );
}

const ALBUM_FILTER_LABELS: Record<AlbumFilter, string> = {
  all: 'All',
  missing: 'Missing',
  owned: 'Owned',
};

/** All, missing or owned slots, as a small segmented control. */
export function AlbumFilterChips({
  value,
  counts,
  onChange,
}: {
  value: AlbumFilter;
  counts: Record<AlbumFilter, number>;
  onChange: (next: AlbumFilter) => void;
}) {
  return (
    <div role="group" aria-label="Show cards" className={cn(SECTION_TABS, 'max-sm:order-last')}>
      {(Object.keys(ALBUM_FILTER_LABELS) as AlbumFilter[]).map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          aria-label={`${ALBUM_FILTER_LABELS[key]} (${counts[key]})`}
          onClick={() => onChange(key)}
          className={sectionTab(value === key)}
        >
          {ALBUM_FILTER_LABELS[key]}
          <span className="ml-1.5 font-mono text-xs tabular-nums">{counts[key]}</span>
        </button>
      ))}
    </div>
  );
}

/** A tilted rubber stamp on a finished set; it lands once, then stays. */
/** The set's best known pictures, side by side across the top of its tile. */
function SetCover({ covers }: { covers: NonNullable<CollectionSetView['covers']> }) {
  const [blur] = useArtworkBlur();
  const [words] = useBlockedWords();
  const [broken, setBroken] = useState<readonly string[]>([]);
  const shown = covers.filter((cover) => !broken.includes(cover.imageUrl));
  if (shown.length === 0) return null;
  return (
    <span aria-hidden className="-mx-4 -mt-4 mb-3 flex h-20 gap-0.5 overflow-hidden">
      {shown.map((cover) => (
        <span key={cover.imageUrl} className="min-w-0 flex-1 overflow-hidden bg-surface-sunken">
          {/* eslint-disable-next-line @next/next/no-img-element -- small remote thumbnail */}
          <img
            src={cover.imageUrl}
            alt=""
            loading="lazy"
            onError={() => setBroken((current) => [...current, cover.imageUrl])}
            className={cn(
              'h-full w-full object-cover object-[50%_25%]',
              blur && matchesBlockedWords(words, cover.title) && 'blur-[8px]',
            )}
          />
        </span>
      ))}
    </span>
  );
}

/** Collects a finished set's reward; coins fly from it to the balance. */
function ClaimSetButton({
  set,
  origin,
  claiming,
  onClaim,
}: {
  set: CollectionSetView;
  origin: string;
  claiming: string | null;
  onClaim: (category: string) => void;
}) {
  const busy = claiming === set.category;
  return (
    <button
      type="button"
      data-claim-origin={origin}
      onClick={() => onClaim(set.category)}
      disabled={claiming !== null}
      className="btn-primary !px-3 !py-1.5 text-xs"
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
      ) : (
        <Award className="h-3.5 w-3.5" aria-hidden />
      )}
      {busy ? 'Claiming…' : `Claim ${formatNumber(set.reward)}`}
    </button>
  );
}

export function CompleteStamp({
  claimed,
  onCover = false,
}: {
  claimed: boolean;
  /** Over the set's pictures, clear of its progress bar and buttons. */
  onCover?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute right-3 z-10 !mt-0 -rotate-12 rounded-md border-2 px-2 py-0.5 font-mono text-[11px] font-black uppercase tracking-[0.2em]',
        claimed ? 'opacity-80' : 'motion-safe:animate-stamp-in',
        onCover ? 'top-7' : 'bottom-5',
        onCover && 'border-amber-300 bg-slate-950/80 text-amber-200',
        !onCover &&
          'border-amber-600 bg-amber-50/80 text-amber-800 dark:border-amber-300 dark:bg-amber-950/60 dark:text-amber-200',
      )}
    >
      Complete
    </span>
  );
}
