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
 * same pattern as pack purchases — the client never computes coins itself.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Award, Coins, Loader2, Lock, LogIn, Trophy } from 'lucide-react';

import {
  ApiError,
  claimAchievement,
  errorMessage,
  getAchievementProgress,
  type AchievementEntry,
} from '@/lib/api-client';
import { ACHIEVEMENT_CATEGORIES } from '@/lib/achievements';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';

export function AchievementsView() {
  const { data: session, status } = useSession();
  const { setCoins } = usePlayer();
  const { notify } = useToast();

  const [entries, setEntries] = useState<AchievementEntry[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [claiming, setClaiming] = useState<string | null>(null);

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

  async function claim(code: string) {
    if (claiming) return;
    setClaiming(code);
    try {
      const result = await claimAchievement(code);
      setCoins(result.coins);
      setEntries(
        (current) =>
          current?.map((entry) => (entry.code === code ? { ...entry, claimed: true } : entry)) ??
          null,
      );
      notify(`+${formatNumber(result.rewardWB)} WikiBidous claimed.`, 'success');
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
          <h2 className="text-lg font-semibold text-white">Earn WikiBidous for playing</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
            51 achievements across collecting, trading, battles, auctions and wealth — each pays
            WikiBidous when claimed.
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
        <p
          role="status"
          className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-sm text-amber-200"
        >
          {claimableCount} reward{claimableCount === 1 ? '' : 's'} ready to claim.
        </p>
      ) : null}

      {groups.map((group) => {
        const claimed = group.entries.filter((entry) => entry.claimed).length;
        return (
          <section key={group.id} aria-label={group.label} className="space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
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
                ? 'bg-amber-400/15 text-amber-300'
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
            <h3 className="truncate text-sm font-semibold text-white">{entry.name}</h3>
            <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{entry.description}</p>
          </div>
        </div>
        {entry.rewardWB > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums text-amber-300">
            <Coins className="h-3.5 w-3.5" aria-hidden />+{formatNumber(entry.rewardWB)}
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
          {claiming ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Coins className="h-4 w-4" aria-hidden />
          )}
          {claiming ? 'Claiming…' : `Claim +${formatNumber(entry.rewardWB)} WB`}
        </button>
      ) : entry.claimed ? (
        <p className="text-center text-xs font-medium text-emerald-300">Claimed</p>
      ) : null}
    </li>
  );
}
