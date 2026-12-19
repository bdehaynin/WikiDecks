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
 * a browsable index of what exists to collect. The claim button enables
 * only at 100% unclaimed, and the player's balance refreshes from the
 * server's figure on success.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  Award,
  Check,
  Heart,
  HeartOff,
  Layers,
  Loader2,
  LogIn,
  Search,
  Sparkles,
} from 'lucide-react';

import {
  claimSetReward,
  discoverCard,
  errorMessage,
  listCollectionSetCards,
  listCollectionSets,
  toDisplayCard,
  unwantWishlistBulk,
  wantCollectionMissingCards,
  type SetCardView,
  type CollectionSetView,
} from '@/lib/api-client';
import {
  ALBUM_MILESTONES,
  albumMilestoneLine,
  countAlbumSlots,
  filterAlbumSlots,
  type AlbumFilter,
} from '@/lib/album';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import { rarityRank, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import type { DisplayCard } from '@/lib/card-types';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';
import {
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  useCardGridSize,
  type CardGridSize,
} from './card-grid-size';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import { ModalShell } from './modal-shell';
import { ConfirmDialog } from './confirm-dialog';
import { RarityFilters } from './rarity-filters';
import { CardDetailsModal } from './cards/card-details-modal';

/** Owned first, then rarest-to-commonest, then alphabetical by title. */
function sortSetCards(cards: SetCardView[]): SetCardView[] {
  return [...cards].sort((a, b) => {
    if (a.owned !== b.owned) return a.owned ? -1 : 1;
    const rarityDelta =
      (b.rarity ? rarityRank(b.rarity) : -1) - (a.rarity ? rarityRank(a.rarity) : -1);
    if (rarityDelta !== 0) return rarityDelta;
    return a.displayTitle.localeCompare(b.displayTitle);
  });
}

// A handful of pages is enough to fully load the vast majority of
// categories so the owned-first sort above reflects the whole set, not
// just whatever page loaded first. Search/rarity filters narrow the rest.
const AUTO_LOAD_PAGES = 8;

/** Above this many cards, "Wishlist N missing" asks before adding them all. */
const WISHLIST_CONFIRM_ABOVE = 50;

export function CollectionSetsView({ scope = 'all' }: { scope?: 'started' | 'all' }) {
  const { data: session, status } = useSession();
  const { setCoins, isPro } = usePlayer();
  const { notify } = useToast();

  const [sets, setSets] = useState<CollectionSetView[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [wishlisting, setWishlisting] = useState<string | null>(null);
  const [confirmWishlist, setConfirmWishlist] = useState<{
    category: string;
    missing: number;
  } | null>(null);
  const [open, setOpen] = useState<CollectionSetView | null>(null);

  const refresh = useCallback(async () => {
    try {
      setSets((await listCollectionSets()).sets);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load collection sets.'));
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (status === 'authenticated') void refresh();
  }, [status, refresh]);

  // A selected collection is addressable so players can bookmark or share it.
  // The category data is loaded asynchronously, so resolve the URL after each
  // list refresh and keep browser back/forward in sync with the popup.
  useEffect(() => {
    const syncOpenSetFromUrl = () => {
      const category = new URL(window.location.href).searchParams.get('category');
      setOpen(category ? (sets.find((set) => set.category === category) ?? null) : null);
    };
    syncOpenSetFromUrl();
    window.addEventListener('popstate', syncOpenSetFromUrl);
    return () => window.removeEventListener('popstate', syncOpenSetFromUrl);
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
    try {
      const result = await claimSetReward(category);
      setCoins(result.coins);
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
          ? `${added} missing card${added === 1 ? '' : 's'} added to your wishlist.`
          : 'All missing cards are already on your wishlist.',
        'success',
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
      notify(`${removed} card${removed === 1 ? '' : 's'} removed from your wishlist.`, 'success');
    } catch (cause) {
      notify(errorMessage(cause, 'Could not update your wishlist.'), 'error');
    } finally {
      setWishlisting(null);
    }
  }

  function openSet(set: CollectionSetView) {
    setOpen(set);
    const url = new URL(window.location.href);
    url.searchParams.set('category', set.category);
    window.history.pushState({ collectionCategory: set.category }, '', url);
  }

  function closeSet() {
    setOpen(null);
    const url = new URL(window.location.href);
    if (!url.searchParams.has('category')) return;
    url.searchParams.delete('category');
    window.history.replaceState(null, '', url);
  }

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <Layers className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to see collection sets</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
            Set completion is tracked per account.
          </p>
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
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Loading sets</span>
      </div>
    );
  }

  const scoped = scope === 'started' ? sets.filter((set) => set.owned > 0) : sets;

  if (sets.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="h-9 w-9 text-slate-600" aria-hidden />}
        title="No sets yet"
        description="No collection sets are available yet."
      />
    );
  }

  if (scope === 'started' && scoped.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="h-9 w-9 text-slate-600" aria-hidden />}
        title="No collections started yet"
        description="A collection appears here once you own a card from a topic with at least 20 cards in the catalogue."
      />
    );
  }

  const query = search.trim().toLocaleLowerCase();
  const visibleSets = scoped.filter(
    (set) =>
      !query ||
      set.category.toLocaleLowerCase().includes(query) ||
      set.description.toLocaleLowerCase().includes(query),
  );

  return (
    <div className="space-y-4">
      <div className="panel space-y-3 p-4">
        <label className="relative block">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search collections…"
            aria-label="Search collections"
            className="w-full rounded-xl border border-surface-border bg-surface-sunken py-2.5 pl-9 pr-3 text-sm text-ink-body placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </label>
      </div>

      {visibleSets.length === 0 ? (
        <EmptyState
          icon={<Search className="h-9 w-9 text-slate-600" aria-hidden />}
          title="No matching collections"
          description="Try another collection name."
        />
      ) : null}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visibleSets.map((set) => {
          const missing = Math.max(set.total - set.owned, 0);
          return (
            <li
              key={set.category}
              className={cn(
                'panel relative space-y-3 overflow-hidden p-4',
                set.complete && !set.claimed && 'ring-2 ring-emerald-400/60',
              )}
            >
              {set.complete ? <CompleteStamp claimed={set.claimed} /> : null}
              <button
                type="button"
                onClick={() => openSet(set)}
                className="block w-full text-left"
                aria-haspopup="dialog"
                aria-label={`${set.category}: view ${set.owned} of ${set.total} cards, ${set.percent}% complete`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-base font-semibold text-ink">{set.category}</h2>
                    <span className="mt-1 inline-flex rounded-full bg-surface-sunken px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      {set.difficultyTier}
                    </span>
                    {set.description ? (
                      <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                        {set.description}
                      </p>
                    ) : null}
                    {set.rewardTitle ? (
                      <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                        Title reward: {set.rewardTitle}
                      </p>
                    ) : null}
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-400/10 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-amber-700 ring-1 ring-inset ring-amber-400/30 dark:text-amber-300">
                    <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                    {formatNumber(set.reward)}
                  </span>
                </div>
                <p className="mt-2 font-mono text-xs tabular-nums text-ink-muted">
                  View {set.owned} / {set.total} cards · {set.percent}%
                </p>
                <AlbumProgressBar
                  className="mt-2"
                  percent={set.percent}
                  complete={set.complete}
                  label={`${set.category}: ${set.owned} of ${set.total} collected`}
                />
              </button>

              <div className="flex flex-wrap gap-2">
                {set.claimed ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-500/30 dark:text-emerald-300">
                    <Check className="h-3.5 w-3.5" aria-hidden />
                    Claimed
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void claim(set.category)}
                    disabled={!set.complete || claiming !== null}
                    className="btn-primary !px-3 !py-1.5 text-xs"
                    title={
                      set.complete
                        ? `Claim ${formatWikicoins(set.reward)}`
                        : 'Complete the set first'
                    }
                  >
                    {claiming === set.category ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Award className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {claiming === set.category ? 'Claiming…' : 'Claim'}
                  </button>
                )}
                {missing > set.wishlisted ? (
                  <button
                    type="button"
                    onClick={() =>
                      void addMissingToWishlist(set.category, missing - set.wishlisted)
                    }
                    disabled={wishlisting !== null}
                    className="btn-ghost !px-3 !py-1.5 text-xs"
                    title={`Add the ${missing - set.wishlisted} unowned articles in this set to your wishlist`}
                  >
                    {wishlisting === set.category ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Heart className="h-3.5 w-3.5" aria-hidden />
                    )}
                    Wishlist {missing - set.wishlisted} missing
                  </button>
                ) : null}
                {set.wishlisted > 0 ? (
                  <button
                    type="button"
                    onClick={() => void removeSetFromWishlist(set.category)}
                    disabled={wishlisting !== null}
                    className="btn-ghost !px-3 !py-1.5 text-xs"
                    title={`Remove this set's ${set.wishlisted} articles from your wishlist`}
                  >
                    <HeartOff className="h-3.5 w-3.5" aria-hidden />
                    Remove {set.wishlisted} from wishlist
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      {open ? (
        <SetCardsPopup
          set={open}
          isPro={isPro}
          onClose={closeSet}
          onDiscovered={() => void refresh()}
        />
      ) : null}

      {confirmWishlist ? (
        <ConfirmDialog
          title="Add the whole set to your wishlist?"
          confirmLabel={`Add ${formatNumber(confirmWishlist.missing)} cards`}
          onConfirm={() =>
            void addMissingToWishlist(confirmWishlist.category, confirmWishlist.missing, true)
          }
          onCancel={() => setConfirmWishlist(null)}
        >
          This adds {formatNumber(confirmWishlist.missing)} missing cards from “
          {confirmWishlist.category}” to your wishlist. You can take them all off again with Remove
          from wishlist on this set.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/**
 * Checklist popup for one category: every card, owned ones in colour, the
 * rest silhouetted. Auto-loads several pages up front so the owned-first
 * sort reflects the whole set rather than just the first page.
 */
function SetCardsPopup({
  set,
  isPro,
  onClose,
  onDiscovered,
}: {
  set: CollectionSetView;
  isPro: boolean;
  onClose: () => void;
  onDiscovered: () => void;
}) {
  const [cards, setCards] = useState<SetCardView[]>([]);
  const [gridSize, setGridSize] = useCardGridSize();
  const [cursor, setCursor] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [slotFilter, setSlotFilter] = useState<AlbumFilter>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [discovering, setDiscovering] = useState<Set<string>>(new Set());
  const discoveringRef = useRef(new Set<string>());
  const [details, setDetails] = useState<DisplayCard | null>(null);
  const [marketSearchHref, setMarketSearchHref] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const load = useCallback(
    async (
      nextCursor: string | null,
      append: boolean,
      pagesLeft = AUTO_LOAD_PAGES,
      preserveCards = false,
    ) => {
      const version = ++requestVersion.current;
      if (append) setIsLoadingMore(true);
      else if (!preserveCards) setIsLoading(true);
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
        if (page.nextCursor && pagesLeft > 1) {
          void load(page.nextCursor, true, pagesLeft - 1);
          return;
        }
      } finally {
        if (requestVersion.current === version) {
          if (!preserveCards) setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [set.category, search, rarity],
  );

  useEffect(() => {
    void load(null, false);
    // Re-run whenever the category, search or rarity filter changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set.category, search, rarity]);

  const sorted = sortSetCards(cards);
  const slotCounts = countAlbumSlots(sorted);
  const visible = filterAlbumSlots(sorted, slotFilter);

  async function openCard(card: SetCardView) {
    if (discoveringRef.current.has(card.wikiTitle)) return;
    discoveringRef.current.add(card.wikiTitle);
    setDiscovering(new Set(discoveringRef.current));
    setError(null);
    try {
      const result = await discoverCard(card.wikiTitle);
      setDetails(toDisplayCard(result.card));
      setMarketSearchHref(
        card.owned ? null : `/auctions?${new URLSearchParams({ q: card.displayTitle })}`,
      );
      if (!card.playable) {
        // Refresh discovered state in the background so other cards remain
        // usable while the collection is being updated.
        void load(null, false, AUTO_LOAD_PAGES, true);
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
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-mono text-xs tabular-nums text-ink-muted">
              {set.owned} / {set.total} collected · {set.percent}%
            </p>
            <p className="inline-flex items-center gap-1 text-xs font-medium text-ink-secondary">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" aria-hidden />
              {albumMilestoneLine(set.owned, set.total)}
            </p>
          </div>
          <AlbumProgressBar
            percent={set.percent}
            complete={set.complete}
            label={`${set.category}: ${set.owned} of ${set.total} collected`}
          />
        </div>
        <label className="relative block">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Find a card in this collection"
            aria-label="Search this collection's cards"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-9 pr-3 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RarityFilters
            selected={new Set(rarity ? [rarity] : [])}
            onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
            onClear={() => setRarity(null)}
            label="Filter this collection by rarity"
          />
          <CardGridSizeControl size={gridSize} onChange={setGridSize} />
        </div>
        <AlbumFilterChips value={slotFilter} counts={slotCounts} onChange={setSlotFilter} />

        {error ? (
          <p role="alert" className="rounded-lg bg-red-950/50 px-3 py-2 text-xs text-red-200">
            {error}
          </p>
        ) : null}

        {isLoading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-ink-muted" aria-busy="true">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading cards…
          </div>
        ) : visible.length > 0 ? (
          <ul className={cardGridClassName(gridSize, 'max-h-[60vh] overflow-y-auto p-1')}>
            {visible.map((card) => (
              <li key={card.cardId} className="min-w-0">
                <CollectionSetCard
                  card={card}
                  gridSize={gridSize}
                  busy={discovering.has(card.wikiTitle)}
                  onSelect={() => void openCard(card)}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg bg-surface-sunken p-3 text-sm text-ink-muted">
            {sorted.length > 0 && slotFilter === 'missing'
              ? 'Nothing missing here. Every slot you loaded is filled.'
              : sorted.length > 0 && slotFilter === 'owned'
                ? 'No cards from this collection yet. Each pack is a new chance.'
                : 'No cards match these filters in this collection.'}
          </p>
        )}
        {cursor ? (
          <button
            type="button"
            onClick={() => void load(cursor, true, 1)}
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
        />
      ) : null}
    </ModalShell>
  );
}

/** Shares catalog faces; unknown profiles keep a neutral frame until opened. */
export function CollectionSetCard({
  card,
  gridSize = 'medium',
  busy = false,
  onSelect,
}: {
  card: SetCardView;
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
              pageUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(card.wikiTitle.replace(/ /g, '_'))}`,
              isFavorite: false,
              acquiredAt: null,
              degraded: [],
              isSensitive: card.isSensitive ?? false,
            }}
            onSelect={onSelect}
            size={cardContentSize(gridSize)}
            gridDensity={gridSize}
            action={
              card.owned ? (
                <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  Owned
                </span>
              ) : (
                <span className="rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-100">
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
    <div role="group" aria-label="Show cards" className="flex flex-wrap gap-1.5">
      {(Object.keys(ALBUM_FILTER_LABELS) as AlbumFilter[]).map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          aria-label={`${ALBUM_FILTER_LABELS[key]} (${counts[key]})`}
          onClick={() => onChange(key)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
            value === key
              ? 'bg-blue-600 text-white ring-blue-600'
              : 'bg-surface-sunken text-ink-secondary ring-surface-border hover:text-ink',
          )}
        >
          {ALBUM_FILTER_LABELS[key]}
          <span className="font-mono tabular-nums opacity-80">{counts[key]}</span>
        </button>
      ))}
    </div>
  );
}

/** A tilted rubber stamp on a finished set; it lands once, then stays. */
export function CompleteStamp({ claimed }: { claimed: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute -right-1 bottom-12 z-10 -rotate-12 rounded-md border-2 px-2 py-0.5 font-mono text-[11px] font-black uppercase tracking-[0.2em] motion-safe:animate-stamp-in',
        claimed
          ? 'border-emerald-600/50 text-emerald-700/60 dark:border-emerald-300/40 dark:text-emerald-300/60'
          : 'border-emerald-600 bg-emerald-50/80 text-emerald-700 dark:border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300',
      )}
    >
      Complete
    </span>
  );
}
