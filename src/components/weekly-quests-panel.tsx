'use client';

/**
 * components/weekly-quests-panel.tsx
 * ---------------------------------------------------------------------------
 * This week's three quests, with a bar each, a link to where to do it and a
 * Claim button once done. Finishing all three unlocks a bonus.
 *
 * Presentational: the Achievements view loads the board and runs the claims,
 * so its one "Rewards ready" banner can count quests and achievements
 * together.
 */

import Link from 'next/link';
import { ArrowRight, Check, Compass, Gift, Loader2 } from 'lucide-react';

import type { WeeklyQuestBoard } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { WikicoinIcon } from './wikicoin-icon';

/** "3d 4h", then "15h", then "40m" as the reset gets close. */
export function formatQuestReset(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor(minutes / 60) % 24;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

export function WeeklyQuestsPanel({
  board,
  claiming,
  onClaim,
}: {
  board: WeeklyQuestBoard;
  claiming: string | null;
  onClaim: (id: string) => void;
}) {
  const doneCount = board.quests.filter((q) => q.done).length;
  const bonusReady = board.bonus.ready && !board.bonus.claimed;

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
          {board.quests.some((quest) => quest.done && !quest.claimed)
            ? 'Claim within'
            : 'New quests in'}{' '}
          {formatQuestReset(board.resetInMs)}
        </span>
      </div>
      <ul className="grid gap-3 md:grid-cols-3">
        {board.quests.map((quest) => {
          const ready = quest.done && !quest.claimed;
          return (
            <li
              key={quest.id}
              className={cn(
                'flex flex-col gap-2 rounded-xl p-4 ring-1',
                ready
                  ? 'bg-amber-400/10 ring-amber-400/40'
                  : 'bg-surface-sunken ring-surface-border',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold text-ink">{quest.title}</span>
                <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <WikicoinIcon className="h-3.5 w-3.5" />+{formatNumber(quest.coins)}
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
                  className={cn(
                    'h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none',
                    quest.done ? 'bg-amber-400' : 'bg-blue-500',
                  )}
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
                    className="btn-primary tap-area relative !px-3 !py-1.5 text-xs"
                    disabled={claiming !== null}
                    data-claim-origin={`quest:${quest.id}`}
                    onClick={() => onClaim(quest.id)}
                    aria-label={`Claim ${quest.title}`}
                  >
                    {claiming === quest.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : null}
                    Claim
                  </button>
                ) : (
                  <Link
                    href={quest.href}
                    className="tap-area relative inline-flex items-center gap-1 font-medium text-ink-accent hover:underline"
                  >
                    Go
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-sunken px-4 py-2.5 ring-1 ring-surface-border">
        <p className="flex items-center gap-2 text-sm text-ink-secondary">
          <Gift className="h-4 w-4 text-ink-accent" aria-hidden />
          {board.bonus.claimed
            ? 'Weekly bonus claimed.'
            : bonusReady
              ? `All three done: your bonus of ${formatWikicoins(board.bonus.coins)} is ready.`
              : `Finish all three for a bonus of ${formatWikicoins(board.bonus.coins)}.`}
        </p>
        {bonusReady ? (
          <button
            type="button"
            className="btn-primary"
            disabled={claiming !== null}
            data-claim-origin="quest:bonus"
            onClick={() => onClaim('bonus')}
          >
            {claiming === 'bonus' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            Claim bonus
          </button>
        ) : null}
      </div>
    </section>
  );
}
