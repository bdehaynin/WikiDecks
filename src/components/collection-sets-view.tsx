'use client';

/**
 * components/collection-sets-view.tsx
 * ---------------------------------------------------------------------------
 * Category collections: one set card per primary category with a progress
 * bar, card previews and the coin reward claim.
 *
 * Owned cards render in full colour; unowned ones render as dark
 * silhouettes (identity hidden behind a "?" — the checklist stays
 * spoiler-free). The claim button enables only at 100% unclaimed, and the
 * player's balance refreshes from the server's figure on success.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Award, Check, Coins, Layers, Loader2, LogIn } from 'lucide-react';

import {
  claimSetReward,
  errorMessage,
  listCollectionSets,
  type CollectionSetView,
} from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { RarityBadge } from './rarity-badge';
import type { RarityTier } from '@/lib/scoring';

export function CollectionSetsView() {
  const { data: session, status } = useSession();
  const { setCoins } = usePlayer();
  const { notify } = useToast();

  const [sets, setSets] = useState<CollectionSetView[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [claiming, setClaiming] = useState<string | null>(null);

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
      notify(`Set complete: +${formatNumber(result.reward)} coins.`, 'success');
      await refresh();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not claim the reward.'));
    } finally {
      setClaiming(null);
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
      <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
        <Layers className="h-9 w-9 text-slate-600" aria-hidden />
        <h2 className="text-lg font-semibold text-white">No sets yet</h2>
        <p className="max-w-md text-sm text-slate-400">
          Sets appear once cards carry a primary category. Re-run the seed to backfill.
        </p>
      </div>
    );
  }

  return (
    <ul className="space-y-4">
      {sets.map((set) => (
        <li key={set.category} className="panel space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-semibold text-white">{set.category}</h2>
              <p className="font-mono text-xs tabular-nums text-slate-400">
                {set.owned} / {set.total} cards collected · {set.percent}%
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/10 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-amber-300 ring-1 ring-inset ring-amber-400/30">
              <Coins className="h-3.5 w-3.5" aria-hidden />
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
                    ? `Claim ${formatNumber(set.reward)} coins`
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

          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {set.cards.map((card) =>
              card.owned ? (
                <li
                  key={card.cardId}
                  className="rounded-lg bg-surface-sunken p-2 ring-1 ring-surface-border"
                >
                  <p className="truncate text-xs font-medium text-slate-200">{card.displayTitle}</p>
                  <div className="mt-1 flex items-center justify-between">
                    <RarityBadge rarity={card.rarity as RarityTier} />
                    <span className="font-mono text-[11px] tabular-nums text-amber-300">
                      {formatNumber(card.power)}
                    </span>
                  </div>
                </li>
              ) : (
                <li
                  key={card.cardId}
                  aria-label="Uncollected card"
                  title="Uncollected"
                  className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-lg bg-black/50 p-2 ring-1 ring-inset ring-surface-border"
                >
                  <span aria-hidden className="text-lg font-bold text-slate-700">
                    ?
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-slate-600">
                    locked
                  </span>
                </li>
              ),
            )}
          </ul>
        </li>
      ))}
    </ul>
  );
}
