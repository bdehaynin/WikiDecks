'use client';

/**
 * components/collection-sets-view.tsx
 * ---------------------------------------------------------------------------
 * Category collections: one set card per primary category with a progress
 * bar, card previews and the coin reward claim.
 *
 * Owned cards render in full colour; unowned ones render as dark
 * silhouettes (identity hidden behind a "?" - the checklist stays
 * spoiler-free). The claim button enables only at 100% unclaimed, and the
 * player's balance refreshes from the server's figure on success.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useSession } from 'next-auth/react';
import { Award, Check, ChevronDown, Heart, Layers, Loader2, LogIn, Search } from 'lucide-react';

import {
  claimSetReward,
  errorMessage,
  listCollectionSetCards,
  listCollectionSets,
  wantCollectionMissingCards,
  type SetCardView,
  type CollectionSetView,
} from '@/lib/api-client';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { RarityBadge } from './rarity-badge';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import { type RarityTier } from '@/lib/scoring';
import { RarityFilters } from './rarity-filters';

export function CollectionSetsView() {
  const { data: session, status } = useSession();
  const { setCoins } = usePlayer();
  const { notify } = useToast();

  const [sets, setSets] = useState<CollectionSetView[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [wishlisting, setWishlisting] = useState<string | null>(null);
  const [cardsBySet, setCardsBySet] = useState<Record<string, SetCardView[]>>({});
  const [cursorBySet, setCursorBySet] = useState<Record<string, string | null>>({});
  const [loadedSets, setLoadedSets] = useState<Set<string>>(() => new Set());
  const [loadingCards, setLoadingCards] = useState<Set<string>>(() => new Set());
  const cardRequestVersion = useRef(new Map<string, number>());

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

  const loadSetCards = useCallback(
    async (category: string, cursor: string | null = null, append = false) => {
      const version = (cardRequestVersion.current.get(category) ?? 0) + 1;
      cardRequestVersion.current.set(category, version);
      if (!append) {
        setLoadedSets((current) => {
          const next = new Set(current);
          next.delete(category);
          return next;
        });
        setCursorBySet((current) => ({ ...current, [category]: null }));
      }
      setLoadingCards((current) => new Set(current).add(category));
      try {
        const page = await listCollectionSetCards({ category, search, rarity, cursor });
        if (cardRequestVersion.current.get(category) !== version) return;
        setCardsBySet((current) => ({
          ...current,
          [category]: append ? [...(current[category] ?? []), ...page.cards] : page.cards,
        }));
        setCursorBySet((current) => ({ ...current, [category]: page.nextCursor }));
        setLoadedSets((current) => new Set(current).add(category));
      } catch (cause) {
        notify(errorMessage(cause, 'Could not load cards in this collection.'));
      } finally {
        if (cardRequestVersion.current.get(category) === version) {
          setLoadingCards((current) => {
            const next = new Set(current);
            next.delete(category);
            return next;
          });
        }
      }
    },
    [notify, rarity, search],
  );

  // Filters apply in the expanded card list. Debounce text so a long query
  // does not issue one database request per keystroke.
  useEffect(() => {
    if (expanded.size === 0 || status !== 'authenticated') return;
    const timer = window.setTimeout(
      () => {
        for (const category of expanded) void loadSetCards(category);
      },
      search ? 250 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [expanded, loadSetCards, search, status]);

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
          <h2 className="text-lg font-semibold text-white">Sign in to see your sets</h2>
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

  if (sets.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="h-9 w-9 text-slate-600" aria-hidden />}
        title="No sets yet"
        description="Sets appear once cards carry a primary category. Re-run the seed to backfill."
      />
    );
  }

  const query = search.trim().toLocaleLowerCase();
  const visibleSets = sets.filter((set) => {
    return (
      (!query || set.category.toLocaleLowerCase().includes(query) || expanded.has(set.category)) &&
      (rarity === null || set.rarities.includes(rarity))
    );
  });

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
            placeholder="Find a collection or a card in an expanded collection"
            aria-label="Search collections and expanded cards"
            className="w-full rounded-xl border border-surface-border bg-surface-sunken py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </label>
        <RarityFilters
          selected={new Set(rarity ? [rarity] : [])}
          onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
          onClear={() => setRarity(null)}
          label="Filter collections by rarity"
        />
      </div>

      {visibleSets.length === 0 ? (
        <EmptyState
          icon={<Search className="h-9 w-9 text-slate-600" aria-hidden />}
          title="No matching collections"
          description="Try another collection name or card title."
        />
      ) : null}
      <ul className="space-y-3">
        {visibleSets.map((set) => {
          const cards = cardsBySet[set.category] ?? [];
          const isExpanded = expanded.has(set.category);
          const missing = Math.max(set.total - set.owned, 0);
          return (
            <li key={set.category} className="panel space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(set.category)) next.delete(set.category);
                      else next.add(set.category);
                      return next;
                    });
                  }}
                  aria-expanded={isExpanded}
                  className="inline-flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 shrink-0 text-slate-500 transition-transform',
                      isExpanded && 'rotate-180',
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-base font-semibold text-white">{set.category}</h2>
                    <p className="font-mono text-xs tabular-nums text-slate-400">
                      {set.owned} / {set.total} collected · {set.percent}%
                    </p>
                  </div>
                </button>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/10 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-amber-300 ring-1 ring-inset ring-amber-400/30">
                  <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                  {formatNumber(set.reward)}
                </span>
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
                    className="btn-primary !px-4 !py-1.5 text-sm"
                    title={
                      set.complete
                        ? `Claim ${formatWikicoins(set.reward)}`
                        : 'Complete the set first'
                    }
                  >
                    {claiming === set.category ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    ) : (
                      <Award className="h-4 w-4" aria-hidden />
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
                    title={`Add ${missing} unowned cards to your wishlist`}
                  >
                    {wishlisting === set.category ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Heart className="h-3.5 w-3.5" aria-hidden />
                    )}
                    Add {missing} to wishlist
                  </button>
                ) : null}
              </div>

              <div
                className="h-2.5 overflow-hidden rounded-full bg-surface-sunken"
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

              {isExpanded ? (
                loadingCards.has(set.category) && !loadedSets.has(set.category) ? (
                  <div
                    className="flex items-center gap-2 py-4 text-sm text-slate-400"
                    aria-busy="true"
                  >
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    Loading cards…
                  </div>
                ) : cards.length > 0 ? (
                  <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {cards.map((card) => (
                      <li
                        key={card.cardId}
                        className={cn(
                          'flex min-w-0 items-center gap-3 rounded-lg p-2.5 ring-1 ring-inset',
                          card.owned
                            ? 'bg-surface-sunken ring-surface-border'
                            : 'bg-black/30 ring-surface-border/70',
                        )}
                      >
                        {card.imageUrl ? (
                          <Image
                            src={card.imageUrl}
                            alt=""
                            width={36}
                            height={48}
                            unoptimized
                            className="h-12 w-9 shrink-0 rounded object-cover"
                          />
                        ) : (
                          <span
                            aria-hidden
                            className="flex h-12 w-9 shrink-0 items-center justify-center rounded bg-white/5 text-slate-600"
                          >
                            ?
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-slate-100">
                            {card.displayTitle}
                          </span>
                          <span className="mt-1 flex items-center gap-2">
                            <RarityBadge rarity={card.rarity as RarityTier} />
                            <span className="font-mono text-[10px] tabular-nums text-slate-500">
                              {card.power} power
                            </span>
                          </span>
                        </span>
                        {card.owned ? (
                          <span className="shrink-0 text-[11px] font-medium text-emerald-300">
                            Owned
                          </span>
                        ) : (
                          <span className="shrink-0 text-[11px] font-medium text-slate-500">
                            Missing
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-lg bg-surface-sunken p-3 text-sm text-slate-400">
                    No cards match these filters in this collection.
                  </p>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setExpanded((current) => new Set(current).add(set.category));
                  }}
                  className="text-xs font-semibold text-blue-300 hover:text-blue-200"
                >
                  View {set.total} cards
                </button>
              )}
              {isExpanded && cursorBySet[set.category] ? (
                <button
                  type="button"
                  onClick={() =>
                    void loadSetCards(set.category, cursorBySet[set.category] ?? null, true)
                  }
                  disabled={loadingCards.has(set.category)}
                  className="btn-ghost !px-3 !py-1.5 text-xs"
                >
                  {loadingCards.has(set.category) ? 'Loading…' : 'Load more cards'}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
