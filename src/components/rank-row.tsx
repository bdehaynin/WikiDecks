/**
 * components/rank-row.tsx
 * ---------------------------------------------------------------------------
 * One row of a ranking, shared by every board on the leaderboard (guilds,
 * Hall of Fame, battle ladder) so they read the same: the
 * rank number always shows, a medal colour marks a paying podium place, the
 * name opens the player's profile, and the viewer's row is highlighted.
 */

import type { ReactNode } from 'react';
import Link from 'next/link';

import type { AvatarCardView } from '@/lib/avatar';
import { cn } from '@/lib/cn';

import { UserAvatar } from './user-avatar';

const MEDAL_TONE: Record<number, string> = {
  1: 'bg-amber-400/20 text-amber-800 ring-amber-500/50 dark:text-amber-200',
  2: 'bg-slate-400/20 text-slate-700 ring-slate-400/60 dark:text-slate-100',
  3: 'bg-orange-700/15 text-orange-800 ring-orange-700/40 dark:text-orange-300',
};

const MEDAL_NAME: Record<number, string> = { 1: 'gold', 2: 'silver', 3: 'bronze' };

/** The rank cell: the number, inside a gold, silver or bronze disc when it earns one. */
export function RankBadge({
  rank,
  medal,
  isSelf = false,
}: {
  rank: number | null;
  medal: boolean;
  isSelf?: boolean;
}) {
  if (rank === null) {
    return <span className="w-7 shrink-0" aria-hidden />;
  }
  const tone = medal ? MEDAL_TONE[rank] : undefined;
  return (
    <span
      className={cn(
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-sm font-bold tabular-nums',
        tone ? cn('ring-1 ring-inset', tone) : isSelf ? 'text-ink-secondary' : 'text-ink-muted',
      )}
      aria-label={tone ? `Rank ${rank}, ${MEDAL_NAME[rank]} medal` : `Rank ${rank}`}
    >
      {rank}
    </span>
  );
}

export function YouTag({ children = 'You' }: { children?: ReactNode }) {
  return (
    <span className="whitespace-nowrap rounded-full bg-blue-500/20 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-blue-800 dark:text-blue-200">
      {children}
    </span>
  );
}

export function RankRow({
  rank,
  medal = false,
  name,
  href,
  onOpen,
  avatar,
  detail,
  extra,
  score,
  isSelf = false,
  selfTag,
  gapBefore = false,
  sticky = false,
}: {
  rank: number | null;
  medal?: boolean;
  name: string;
  /** Where the name leads, usually the player's profile. */
  href?: string;
  /** What the name opens when it has no page of its own (a guild). */
  onOpen?: () => void;
  /** Omit for rows without a picture (guilds). */
  avatar?: { src: string | null; avatarCard: AvatarCardView | null };
  /** Small grey line under the name. */
  detail?: ReactNode;
  /** Badges after the name (achievements). */
  extra?: ReactNode;
  score: string;
  isSelf?: boolean;
  /** The tag on the viewer's row, when it is not a player ("Your guild"). */
  selfTag?: string;
  /** Shows "..." above the row when ranks were skipped. */
  gapBefore?: boolean;
  /**
   * Keeps the row in view at the bottom of the screen while its list is on
   * screen (the viewer's own row), above the phone's bottom bar.
   */
  sticky?: boolean;
}) {
  return (
    <li
      className={cn(
        sticky &&
          'sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] z-10 rounded-lg bg-surface [box-shadow:var(--shadow-raised-lg)] xl:bottom-4',
      )}
    >
      {gapBefore ? (
        <p aria-hidden className="py-0.5 text-center text-xs text-ink-muted">
          ...
        </p>
      ) : null}
      <div
        className={cn(
          'flex items-center gap-3 px-3 py-2',
          isSelf && 'rounded-lg bg-blue-500/10 ring-1 ring-inset ring-blue-500/40',
        )}
      >
        <RankBadge rank={rank} medal={medal} isSelf={isSelf} />
        {avatar ? (
          <UserAvatar username={name} src={avatar.src} avatarCard={avatar.avatarCard} />
        ) : null}
        <div className="min-w-0 flex-1">
          {/* On a phone the badges go under a long name instead of cutting it. */}
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-ink-body sm:flex-nowrap">
            {href ? (
              <Link
                prefetch={false}
                href={href}
                translate="no"
                className="truncate hover:text-ink hover:underline max-xl:-my-2.5 max-xl:py-2.5"
              >
                {name}
              </Link>
            ) : onOpen ? (
              <button
                type="button"
                onClick={onOpen}
                translate="no"
                className="truncate hover:text-ink hover:underline max-xl:-my-2.5 max-xl:py-2.5"
              >
                {name}
              </button>
            ) : (
              <span translate="no" className="truncate">
                {name}
              </span>
            )}
            {isSelf ? <YouTag>{selfTag}</YouTag> : null}
            {extra}
          </p>
          {detail ? (
            <p
              className={cn(
                'text-[11px] tabular-nums',
                isSelf ? 'text-ink-secondary' : 'text-ink-muted',
              )}
            >
              {detail}
            </p>
          ) : null}
        </div>
        <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300">
          {score}
        </span>
      </div>
    </li>
  );
}

/** Link to a player's public profile. */
/** Where a deleted player's nickname leads. */
export const DELETED_PROFILE_HREF = '/profile?deleted=1';

export function profileHref(userId: string): string {
  return `/profile?userId=${encodeURIComponent(userId)}`;
}

/** The rules of a board: one line always shown, the rest behind "How it works". */
export function BoardRules({ summary, children }: { summary: ReactNode; children?: ReactNode }) {
  return (
    <div className="space-y-1 text-xs text-ink-muted">
      <p>{summary}</p>
      {children ? (
        <details className="group">
          <summary className="cursor-pointer select-none font-medium text-ink-accent hover:underline max-xl:py-2">
            How it works
          </summary>
          <div className="mt-1.5 space-y-1.5 text-ink-muted">{children}</div>
        </details>
      ) : null}
    </div>
  );
}
