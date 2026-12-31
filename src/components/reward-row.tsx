/**
 * components/reward-row.tsx
 * ---------------------------------------------------------------------------
 * One goal on the Rewards page, a weekly quest or an achievement, drawn the
 * same way: what to do, how far along, what it pays, and one action.
 */

import type { ReactNode } from 'react';
import { ArrowRight, Check, Loader2 } from 'lucide-react';

import { cn } from '@/lib/cn';
import { formatNumber, formatWikicoins } from '@/lib/format';

import { EarlyLink } from './early-link';
import { WikicoinIcon } from './wikicoin-icon';

/** Rows sit in one panel, split by lines instead of boxes: two columns on a PC. */
export const REWARD_LIST =
  '[&>li]:border-t [&>li]:border-surface-border lg:grid lg:grid-cols-2 lg:gap-x-10';

export type RewardStatus = 'open' | 'ready' | 'claimed';

export function RewardRow({
  title,
  hint,
  coins,
  progress,
  goal,
  status,
  href,
  claimOrigin,
  claiming,
  disabled,
  onClaim,
  children,
}: {
  title: string;
  hint?: ReactNode;
  coins: number;
  progress: number;
  /** A bar shows from 2 up: "0 of 1" says nothing. */
  goal: number | null;
  status: RewardStatus;
  /** Where to do it; none when there is nowhere to go. */
  href?: string;
  claimOrigin: string;
  claiming: boolean;
  disabled: boolean;
  onClaim: () => void;
  /** The "+N" that floats up after a claim. */
  children?: ReactNode;
}) {
  const showBar = goal !== null && goal > 1 && status === 'open';
  const shown = goal === null ? 0 : Math.min(progress, goal);
  return (
    <li className="relative flex items-center gap-2 py-3 sm:gap-3">
      <div className={cn('min-w-0 flex-1', status === 'claimed' && 'opacity-60')}>
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {hint ? <p className="text-xs text-ink-muted">{hint}</p> : null}
        {showBar ? (
          <div className="mt-1.5 flex items-center gap-2">
            <div
              className="h-1.5 max-w-48 flex-1 overflow-hidden rounded-full bg-surface-sunken"
              role="progressbar"
              aria-label={`${title} progress`}
              aria-valuemin={0}
              aria-valuemax={goal}
              aria-valuenow={shown}
            >
              <div
                className="h-full rounded-full bg-blue-500 transition-[width] duration-700 motion-reduce:transition-none"
                style={{ width: `${(shown / goal) * 100}%` }}
              />
            </div>
            <span className="text-xs tabular-nums text-ink-secondary">
              {formatNumber(shown)} of {formatNumber(goal)}
            </span>
          </div>
        ) : null}
      </div>
      <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300">
        <WikicoinIcon className="h-3.5 w-3.5" />
        {formatNumber(coins)}
        <span className="sr-only"> WikiCoins</span>
      </span>
      <div className="flex w-16 shrink-0 justify-end">
        {status === 'ready' ? (
          <button
            type="button"
            data-claim-origin={claimOrigin}
            onClick={onClaim}
            disabled={disabled}
            className="btn-primary tap-area relative !px-3 !py-1.5 text-xs"
            aria-label={`Claim ${title}, +${formatWikicoins(coins)}`}
          >
            {claiming ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            Claim
          </button>
        ) : status === 'claimed' ? (
          <span className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <Check className="h-3.5 w-3.5" aria-hidden /> Claimed
          </span>
        ) : href ? (
          <EarlyLink
            href={href}
            className="tap-area relative inline-flex items-center gap-1 text-xs font-medium text-ink-accent hover:underline"
            aria-label={`Go: ${title}`}
          >
            Go
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </EarlyLink>
        ) : null}
      </div>
      {children}
    </li>
  );
}
