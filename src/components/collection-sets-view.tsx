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

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useSession } from 'next-auth/react';
import { Award, Check, ChevronDown, Heart, Layers, Loader2, LogIn, Search } from 'lucide-react';

import {
  claimSetReward,
  errorMessage,
  listCollectionSets,
  wantWishlistCards,
  type CollectionSetView,
} from '@/lib/api-client';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { RarityBadge } from './rarity-badge';
import { WikicoinIcon } from './wikicoin-icon';
import { EmptyState } from './empty-state';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { RARITY_CHIP } from '@/lib/rarity-styles';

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

  async function addMissingToWishlist(set: CollectionSetView) {
    const ids = set.cards.filter((card) => !card.owned).map((card) => card.cardId);
    if (ids.length === 0) return;
    setWishlisting(set.category);
    try {
      let added = 0;
      for (let start = 0; start < ids.length; start += 500) {
        const result = await wantWishlistCards(ids.slice(start, start + 500));
        added += result.added;
      }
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
    const categoryMatches = set.category.toLocaleLowerCase().includes(query);
    const matchingCards = set.cards.some(
      (card) =>
        (rarity === null || card.rarity === rarity) &&
        (!query || categoryMatches || card.displayTitle.toLocaleLowerCase().includes(query)),
    );
    return matchingCards || (categoryMatches && rarity === null);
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
            placeholder="Find a collection or card"
            aria-label="Search collections and cards"
            className="w-full rounded-xl border border-surface-border bg-surface-sunken py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </label>
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Filter collections by rarity"
        >
          <span className="mr-1 text-xs font-medium text-slate-500">Rarity</span>
          {RARITY_TIERS.map((tier) => (
            <button
              key={tier}
              type="button"
              onClick={() => setRarity(rarity === tier ? null : tier)}
              aria-pressed={rarity === tier}
              aria-label={`Filter ${RARITY_LABELS[tier]}`}
              className={cn(
                'rounded-lg px-2.5 py-1 text-xs font-bold ring-1 ring-inset transition',
                RARITY_CHIP[tier],
                rarity === tier ? 'ring-white/60' : 'opacity-65 hover:opacity-100',
              )}
            >
              {tier === 'PC'
                ? 'UC'
                : tier === 'COMMON'
                  ? 'C'
                  : tier === 'RARE'
                    ? 'R'
                    : tier === 'SUPER_RARE'
                      ? 'SR'
                      : tier === 'ULTRA_RARE'
                        ? 'UR'
                        : 'L'}
            </button>
          ))}
          {rarity ? (
            <button
              type="button"
              onClick={() => setRarity(null)}
              className="ml-auto text-xs text-slate-400 underline underline-offset-2 hover:text-white"
            >
              Clear rarity
            </button>
          ) : null}
        </div>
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
          const categoryMatches = set.category.toLocaleLowerCase().includes(query);
          const cards = set.cards.filter(
            (card) =>
              (rarity === null || card.rarity === rarity) &&
              (!query || categoryMatches || card.displayTitle.toLocaleLowerCase().includes(query)),
          );
          const isExpanded = expanded.has(set.category);
          const missing = set.cards.filter((card) => !card.owned).length;
          return (
            <li key={set.category} className="panel space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(set.category)) next.delete(set.category);
                      else next.add(set.category);
                      return next;
                    })
                  }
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
                    onClick={() => void addMissingToWishlist(set)}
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
                cards.length > 0 ? (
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
                  onClick={() => setExpanded((current) => new Set(current).add(set.category))}
                  className="text-xs font-semibold text-blue-300 hover:text-blue-200"
                >
                  View {set.total} cards
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
