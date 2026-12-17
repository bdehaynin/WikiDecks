'use client';

/**
 * components/weekly-quests-panel.tsx
 * ---------------------------------------------------------------------------
 * This week's three quests, with a bar each, a link to where to do it and a
 * Claim button once done. Finishing all three unlocks a bonus.
 */

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { Check, Compass, Gift, Loader2 } from 'lucide-react';

import {
  claimWeeklyQuest,
  errorMessage,
  getWeeklyQuests,
  type WeeklyQuestBoard,
} from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { usePlayer } from './player-provider';
import { WikicoinIcon } from './wikicoin-icon';

export function WeeklyQuestsPanel() {
  const { setCoins } = usePlayer();
  const [board, setBoard] = useState<WeeklyQuestBoard | null>(null);
  const [error, setError] = useState('');
  const [claiming, setClaiming] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBoard(await getWeeklyQuests());
      setError('');
    } catch (cause) {
      setError(errorMessage(cause, 'Could not load this week’s quests.'));
    }
  }, []);
  useVisiblePolling(load, 60_000);

  async function claim(id: string) {
    setClaiming(id);
    setError('');
    try {
      const result = await claimWeeklyQuest(id);
      setCoins(result.balance);
      await load();
    } catch (cause) {
      setError(errorMessage(cause, 'Could not claim that reward.'));
    } finally {
      setClaiming(null);
    }
  }

  if (!board) {
    return error ? (
      <p role="alert" className="text-sm text-red-700 dark:text-red-300">
        {error}
      </p>
    ) : null;
  }

  const days = Math.floor(board.resetInMs / 86_400_000);
  const hours = Math.floor(board.resetInMs / 3_600_000) % 24;
  const doneCount = board.quests.filter((q) => q.done).length;

  return (
    <section className="panel space-y-4 p-5" aria-label="Weekly quests">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
          <Compass className="h-5 w-5 text-ink-accent" aria-hidden />
          This week’s quests
          <span className="text-sm font-normal text-ink-muted">
            {doneCount}/{board.quests.length}
          </span>
        </h2>
        <span className="text-xs text-ink-muted">
          New quests in {days}d {hours}h
        </span>
      </div>
      <ul className="grid gap-3 md:grid-cols-3">
        {board.quests.map((quest) => (
          <li
            key={quest.id}
            className="flex flex-col gap-2 rounded-xl bg-surface-sunken p-4 ring-1 ring-surface-border"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="font-semibold text-ink">{quest.title}</span>
              <span className="flex shrink-0 items-center gap-1 text-xs text-ink-secondary">
                <WikicoinIcon className="h-3.5 w-3.5" />
                {formatNumber(quest.coins)}
              </span>
            </div>
            <p className="text-xs text-ink-muted">{quest.hint}</p>
            <div
              className="h-2 rounded-full bg-[var(--panel-solid)]"
              role="progressbar"
              aria-label={`${quest.title} progress`}
              aria-valuemin={0}
              aria-valuemax={quest.goal}
              aria-valuenow={quest.progress}
            >
              <div
                className="h-full rounded-full bg-blue-500 transition-[width] duration-700 motion-reduce:transition-none"
                style={{ width: `${(quest.progress / quest.goal) * 100}%` }}
              />
            </div>
            <div className="mt-auto flex items-center justify-between gap-2 text-xs text-ink-secondary">
              <span>
                {quest.progress}/{quest.goal}
              </span>
              {quest.claimed ? (
                <span className="flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                  <Check className="h-3.5 w-3.5" aria-hidden /> Claimed
                </span>
              ) : quest.done ? (
                <button
                  type="button"
                  className="btn-primary !px-3 !py-1.5 text-xs"
                  disabled={claiming !== null}
                  onClick={() => void claim(quest.id)}
                  aria-label={`Claim ${quest.title}`}
                >
                  {claiming === quest.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : null}
                  Claim
                </button>
              ) : (
                <Link href={quest.href} className="font-medium text-ink-accent hover:underline">
                  Go
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5">
        <p className="flex items-center gap-2 text-sm text-amber-800 dark:text-amber-200">
          <Gift className="h-4 w-4" aria-hidden />
          {board.bonus.claimed
            ? 'Weekly bonus claimed. See you Monday.'
            : `Finish all three for a ${formatNumber(board.bonus.coins)}-coin bonus.`}
        </p>
        {board.bonus.ready && !board.bonus.claimed ? (
          <button
            type="button"
            className="btn-primary"
            disabled={claiming !== null}
            onClick={() => void claim('bonus')}
          >
            Claim bonus
          </button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}
