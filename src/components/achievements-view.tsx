'use client';

/**
 * components/achievements-view.tsx
 * ---------------------------------------------------------------------------
 * Trophy room: all 51 reward achievements plus the event guild set, grouped
 * by category with progress bars and one-tap WikiBidous claims.
 *
 * Progress is evaluated server-side on every load (thresholds live in
 * `lib/server/achievements.ts`), so the bars and the claim payouts read the
 * same truth. Claiming writes the server balance into `PlayerProvider`, the
 * same pattern as pack purchases - the client never computes coins itself.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Award, Loader2, Lock, LogIn, Trophy } from 'lucide-react';

import {
  ApiError,
  claimAchievement,
  claimAllAchievements,
  errorMessage,
  getAchievementProgress,
  type AchievementEntry,
} from '@/lib/api-client';
import { ACHIEVEMENT_CATEGORIES } from '@/lib/achievements';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { WikicoinIcon } from './wikicoin-icon';

/**
 * Mark claimed codes and re-read the wealth bars (Treasury) against the new
 * balance a claim returns, so they move without a reload. Wealth progress is
 * the coin balance itself (`lib/server/achievements.ts`), and a claim credits
 * coins, so it can change on any claim.
 */
function afterClaim(
  entries: AchievementEntry[] | null,
  claimed: ReadonlySet<string>,
  coins: number,
): AchievementEntry[] | null {
  return (
    entries?.map((entry) => {
      const next = claimed.has(entry.code) ? { ...entry, claimed: true } : entry;
      if (next.category !== 'wealth' || next.target === null || next.target <= 0) return next;
      return {
        ...next,
        progress: coins,
        percent: Math.min(100, Math.floor((coins / next.target) * 100)),
        unlocked: coins >= next.target,
      };
    }) ?? null
  );
}

export function AchievementsView() {
  const { data: session, status } = useSession();
  const { setCoins } = usePlayer();
  const { notify } = useToast();

  const [entries, setEntries] = useState<AchievementEntry[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [isClaimingAll, setIsClaimingAll] = useState(false);

  const isSignedIn = Boolean(session?.user);

  const load = useCallback(async () => {
    if (!isSignedIn) {
      setEntries(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const result = await getAchievementProgress();
      setEntries(result.entries);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load achievements.'));
    } finally {
      setIsLoading(false);
    }
  }, [isSignedIn, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, AchievementEntry[]>();
    for (const entry of entries ?? []) {
      const list = map.get(entry.category) ?? [];
      list.push(entry);
      map.set(entry.category, list);
    }
    return ACHIEVEMENT_CATEGORIES.map(({ id, label }) => ({
      id,
      label,
      entries: (map.get(id) ?? []).sort(
        (a, b) => Number(b.unlocked) - Number(a.unlocked) || b.percent - a.percent,
      ),
    })).filter((group) => group.entries.length > 0);
  }, [entries]);

  const claimableCount = entries?.filter((entry) => entry.unlocked && !entry.claimed).length ?? 0;
  const claimableTotalWB =
    entries?.reduce(
      (sum, entry) => sum + (entry.unlocked && !entry.claimed ? entry.rewardWB : 0),
      0,
    ) ?? 0;

  async function claim(code: string) {
    if (claiming || isClaimingAll) return;
    setClaiming(code);
    try {
      const result = await claimAchievement(code);
      setCoins(result.coins);
      setEntries((current) => afterClaim(current, new Set([code]), result.coins));
      notify(`+${formatWikicoins(result.rewardWB)} claimed.`, 'success');
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 409
          ? errorMessage(cause, 'Already claimed or not earned yet.')
          : errorMessage(cause, 'Could not claim the reward.');
      notify(message);
    } finally {
      setClaiming(null);
    }
  }

  async function claimAll() {
    if (claiming || isClaimingAll || claimableCount === 0) return;
    setIsClaimingAll(true);
    try {
      const result = await claimAllAchievements();
      setCoins(result.coins);
      if (result.claimed.length > 0) {
        setEntries((current) => afterClaim(current, new Set(result.claimed), result.coins));
        notify(
          `+${formatWikicoins(result.totalWB)} claimed across ${result.claimed.length} achievement${result.claimed.length === 1 ? '' : 's'}.`,
          'success',
        );
      } else {
        await load();
      }
    } catch (cause) {
      notify(errorMessage(cause, 'Could not claim the rewards.'));
    } finally {
      setIsClaimingAll(false);
    }
  }

  if (status === 'loading' || (isLoading && entries === null)) {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Loading achievements</span>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <Trophy className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to view achievements</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
            Complete achievements to earn WikiCoins.
          </p>
        </div>
        <Link href="/login?callbackUrl=/achievements" className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {claimableCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5">
          <p role="status" className="text-sm text-amber-700 dark:text-amber-200">
            {claimableCount} reward{claimableCount === 1 ? '' : 's'} ready to claim.
          </p>
          <button
            type="button"
            onClick={() => void claimAll()}
            disabled={isClaimingAll || claiming !== null}
            className="btn-primary"
          >
            {isClaimingAll ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <WikicoinIcon />
            )}
            {isClaimingAll ? 'Claiming…' : `Claim all +${formatWikicoins(claimableTotalWB)}`}
          </button>
        </div>
      ) : null}

      {groups.map((group) => {
        const claimed = group.entries.filter((entry) => entry.claimed).length;
        return (
          <section key={group.id} aria-label={group.label} className="space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-ink-muted">
                {group.label}
              </h2>
              <span className="font-mono text-xs tabular-nums text-slate-500">
                {claimed}/{group.entries.length} claimed
              </span>
            </div>
            <ul className="grid gap-3 md:grid-cols-2">
              {group.entries.map((entry) => (
                <AchievementCard
                  key={entry.code}
                  entry={entry}
                  claiming={claiming === entry.code}
                  onClaim={() => void claim(entry.code)}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function AchievementCard({
  entry,
  claiming,
  onClaim,
}: {
  entry: AchievementEntry;
  claiming: boolean;
  onClaim: () => void;
}) {
  const claimable = entry.unlocked && !entry.claimed;
  return (
    <li className={cn('panel space-y-2 p-4', entry.claimed && 'opacity-75')}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            className={cn(
              'mt-0.5 rounded-lg p-1.5',
              entry.unlocked
                ? 'bg-amber-400/15 text-amber-700 dark:text-amber-300'
                : 'bg-surface-sunken text-slate-600',
            )}
          >
            {entry.unlocked ? (
              <Award className="h-4 w-4" aria-hidden />
            ) : (
              <Lock className="h-4 w-4" aria-hidden />
            )}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-ink">{entry.name}</h3>
            <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{entry.description}</p>
          </div>
        </div>
        {entry.rewardWB > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums text-amber-700 dark:text-amber-300">
            <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />+{formatNumber(entry.rewardWB)}
          </span>
        ) : (
          <span className="shrink-0 rounded-full bg-surface-sunken px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-inset ring-surface-border">
            auto
          </span>
        )}
      </div>

      {entry.target !== null ? (
        <div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-surface-sunken"
            role="progressbar"
            aria-valuenow={entry.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${entry.name} progress`}
          >
            <div
              className={cn(
                'h-full rounded-full transition-[width]',
                entry.unlocked ? 'bg-amber-400' : 'bg-blue-500',
              )}
              style={{ width: `${entry.percent}%` }}
            />
          </div>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
            {formatNumber(Math.min(entry.progress, entry.target))}/{formatNumber(entry.target)} ·{' '}
            {entry.percent}%
          </p>
        </div>
      ) : null}

      {claimable ? (
        <button type="button" onClick={onClaim} disabled={claiming} className="btn-primary w-full">
          {claiming ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <WikicoinIcon />}
          {claiming ? 'Claiming…' : `Claim +${formatWikicoins(entry.rewardWB)}`}
        </button>
      ) : entry.claimed ? (
        <p className="text-center text-xs font-medium text-emerald-700 dark:text-emerald-300">
          Claimed
        </p>
      ) : null}
    </li>
  );
}
