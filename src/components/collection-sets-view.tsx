'use client';

/**
 * components/collection-sets-view.tsx
 * ---------------------------------------------------------------------------
 * Category collections: one row per category with a progress bar, a
 * owned/total counter and the coin reward claim. Clicking a row opens a
 * popup checklist of playable cards in that category - owned cards render
 * in full colour, unowned ones render greyed out - ordered owned first,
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
import Image from 'next/image';
import { useSession } from 'next-auth/react';
import { Award, Check, Heart, Layers, Loader2, LogIn, Search } from 'lucide-react';

import {
  claimSetReward,
  discoverCard,
  errorMessage,
  listCollectionSetCards,
  listCollectionSets,
  toDisplayCard,
  wantCollectionMissingCards,
  type SetCardView,
  type CollectionSetView,
} from '@/lib/api-client';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import { rarityRank, type RarityTier } from '@/lib/scoring';
import type { DisplayCard } from '@/lib/card-types';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { RarityBadge } from './rarity-badge';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import { ModalShell } from './modal-shell';
import { RarityFilters } from './rarity-filters';
import { CardDetailsModal } from './cards/card-details-modal';

/** Owned first, then rarest-to-commonest, then alphabetical by title. */
function sortSetCards(cards: SetCardView[]): SetCardView[] {
  return [...cards].sort((a, b) => {
    if (a.owned !== b.owned) return a.owned ? -1 : 1;
    const rarityDelta = (b.rarity ? rarityRank(b.rarity) : -1) - (a.rarity ? rarityRank(a.rarity) : -1);
    if (rarityDelta !== 0) return rarityDelta;
    return a.displayTitle.localeCompare(b.displayTitle);
  });
}

// A handful of pages is enough to fully load the vast majority of
// categories so the owned-first sort above reflects the whole set, not
// just whatever page loaded first. Search/rarity filters narrow the rest.
const AUTO_LOAD_PAGES = 8;

export function CollectionSetsView({ scope = 'all' }: { scope?: 'started' | 'all' }) {
  const { data: session, status } = useSession();
  const { setCoins, isPro } = usePlayer();
  const { notify } = useToast();

  const [sets, setSets] = useState<CollectionSetView[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [wishlisting, setWishlisting] = useState<string | null>(null);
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
      notify(`Set complete: +${formatWikicoins(result.reward)}.`, 'success');
      await refresh();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not claim the reward.'));
    } finally {
      setClaiming(null);
    }
  }

  async function addMissingToWishlist(category: string) {
    setWishlisting(category);
    try {
      const { added } = await wantCollectionMissingCards(category);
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
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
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
          const missing = Math.max(set.available - set.owned, 0);
          return (
            <li key={set.category} className="panel space-y-3 p-4">
              <button
                type="button"
                onClick={() => setOpen(set)}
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
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-400">
                        {set.description}
                      </p>
                    ) : null}
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-400/10 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-amber-300 ring-1 ring-inset ring-amber-400/30">
                    <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                    {formatNumber(set.reward)}
                  </span>
                </div>
                <p className="mt-2 font-mono text-xs tabular-nums text-slate-400">
                  View {set.owned} / {set.total} cards · {set.percent}%
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {set.available.toLocaleString()} currently playable
                </p>
                <div
                  className="mt-2 h-2.5 overflow-hidden rounded-full bg-surface-sunken"
                  role="img"
                  aria-label={`${set.category}: ${set.owned} of ${set.total} collected`}
                >
                  <div
                    className={cn(
                      'h-full rounded-full transition-all',
                      set.complete
                        ? 'bg-gradient-to-r from-emerald-500 to-blue-500'
                        : 'bg-gradient-to-r from-blue-500 to-violet-500',
                    )}
                    style={{ width: `${set.percent}%` }}
                  />
                </div>
              </button>

              <div className="flex flex-wrap gap-2">
                {set.claimed ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 ring-1 ring-inset ring-emerald-500/30">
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
                {missing > 0 ? (
                  <button
                    type="button"
                    onClick={() => void addMissingToWishlist(set.category)}
                    disabled={wishlisting !== null}
                    className="btn-ghost !px-3 !py-1.5 text-xs"
                    title={`Add ${missing} playable, unowned cards to your wishlist`}
                  >
                    {wishlisting === set.category ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Heart className="h-3.5 w-3.5" aria-hidden />
                    )}
                    Wishlist {missing} available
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
          onClose={() => setOpen(null)}
          onDiscovered={() => void refresh()}
        />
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
  const [cursor, setCursor] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [discovering, setDiscovering] = useState<string | null>(null);
  const [details, setDetails] = useState<DisplayCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const load = useCallback(
    async (nextCursor: string | null, append: boolean, pagesLeft = AUTO_LOAD_PAGES) => {
      const version = ++requestVersion.current;
      if (append) setIsLoadingMore(true);
      else setIsLoading(true);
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
          setIsLoading(false);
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

  async function loadCard(wikiTitle: string) {
    if (discovering) return;
    setDiscovering(wikiTitle);
    setError(null);
    try {
      const result = await discoverCard(wikiTitle);
      setDetails(toDisplayCard(result.card));
      await load(null, false);
      onDiscovered();
    } catch (cause) {
      setError(errorMessage(cause, `Could not load ${wikiTitle} from Wikipedia.`));
    } finally {
      setDiscovering(null);
    }
  }

  return (
    <ModalShell title={set.category} onClose={onClose} wide>
      <div className="space-y-3">
        <p className="font-mono text-xs tabular-nums text-slate-400">
          {set.owned} / {set.total} collected · {set.percent}%
        </p>
        <p className="text-xs text-slate-500">
          Missing catalog entries appear as placeholders. Select one to fetch its details and rarity from Wikipedia and add it to the catalog.
        </p>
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
        <RarityFilters
          selected={new Set(rarity ? [rarity] : [])}
          onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
          onClear={() => setRarity(null)}
          label="Filter this collection by rarity"
        />

        {error ? (
          <p role="alert" className="rounded-lg bg-red-950/50 px-3 py-2 text-xs text-red-200">
            {error}
          </p>
        ) : null}

        {isLoading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-slate-400" aria-busy="true">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading cards…
          </div>
        ) : sorted.length > 0 ? (
          <ul className="grid max-h-[55vh] grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
            {sorted.map((card) => (
              <li
                key={card.cardId}
                className={cn(
                  'flex min-w-0 items-center gap-3 rounded-lg p-2.5 ring-1 ring-inset',
                  !card.playable
                    ? 'border-l-2 border-slate-500/60 bg-gradient-to-r from-slate-500/10 to-surface-sunken ring-surface-border/70'
                    : card.owned
                      ? 'bg-surface-sunken ring-surface-border'
                      : 'ring-surface-border/70 bg-black/30',
                )}
              >
                {card.imageUrl ? (
                  <Image
                    src={card.imageUrl}
                    alt=""
                    width={36}
                    height={48}
                    unoptimized
                    className={cn(
                      'h-12 w-9 shrink-0 rounded object-cover',
                      !card.owned && 'opacity-40 grayscale',
                    )}
                  />
                ) : (
                  <span
                    aria-hidden
                    className="flex h-12 w-9 shrink-0 items-center justify-center rounded bg-white/5 text-slate-600"
                  >
                    ?
                  </span>
                )}
                {card.playable ? (
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        'block truncate text-xs font-medium',
                        card.owned ? 'text-ink-body' : 'text-slate-500',
                      )}
                    >
                      {card.displayTitle}
                    </span>
                    <span className="mt-1 flex items-center gap-2">
                      {card.rarity ? <RarityBadge rarity={card.rarity} /> : null}
                      <span className="font-mono text-[10px] tabular-nums text-slate-500">
                        {card.power} power
                      </span>
                    </span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void loadCard(card.wikiTitle)}
                    disabled={discovering !== null}
                    aria-label={`${discovering === card.wikiTitle ? 'Loading' : 'Load'} ${card.displayTitle} from Wikipedia`}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-ink-body">{card.displayTitle}</span>
                      <span className="mt-1 block text-[10px] text-slate-500">Not playable yet · rarity loads with details</span>
                    </span>
                    <span className="shrink-0 text-[11px] font-medium text-emerald-300">
                      {discovering === card.wikiTitle ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : (
                        'Load card'
                      )}
                    </span>
                  </button>
                )}
                {card.playable && card.owned ? (
                  <span className="shrink-0 text-[11px] font-medium text-emerald-300">Owned</span>
                ) : card.playable ? (
                  <span className="shrink-0 text-[11px] font-medium text-slate-500">Missing</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg bg-surface-sunken p-3 text-sm text-slate-400">
            No cards match these filters in this collection.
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
          owner={null}
          isPro={isPro}
          onClose={() => setDetails(null)}
          onChanged={() => void load(null, false)}
        />
      ) : null}
    </ModalShell>
  );
}
