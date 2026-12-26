/**
 * components/ranked-board.tsx
 * ---------------------------------------------------------------------------
 * The ranking body shared by the player boards (Battle race, Theme contest,
 * Hall of Fame, battle ladder):
 *
 * - a podium for the paying top three, laid out 2-1-3, where an empty step
 *   shows a ghost player and what the place pays;
 * - the rest as `RankRow`s, the viewer's own row sticking to the bottom of
 *   the screen while the list is in view, so "where am I" never needs a
 *   scroll;
 * - the Friends filter: only the viewer and their friends, global ranks
 *   kept, no podium.
 */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { UserPlus, UserRound } from 'lucide-react';

import type { AvatarCardView } from '@/lib/avatar';
import { cn } from '@/lib/cn';
import { PODIUM_SIZE, type LeaderboardScope } from '@/lib/leaderboard-hints';

import { profileHref, RankRow, YouTag } from './rank-row';
import { UserAvatar } from './user-avatar';

export interface BoardEntry {
  userId: string;
  rank: number;
  /** True when this row holds a paying podium place. */
  medal: boolean;
  name: string;
  avatar: { src: string | null; avatarCard: AvatarCardView | null };
  detail?: ReactNode;
  extra?: ReactNode;
  score: string;
}

/** What an empty podium step offers: a hint and one button. */
export interface FreeStep {
  /** The line under an empty step; a function when each place pays something else. */
  hint: string | ((place: number) => string);
  href: string;
  label: string;
}

const STEP_TONE: Record<number, { ring: string; block: string; height: string }> = {
  1: {
    ring: 'ring-amber-400',
    block: 'bg-amber-400/25 text-amber-800 dark:text-amber-200',
    height: 'h-16',
  },
  2: {
    ring: 'ring-slate-300',
    block: 'bg-slate-400/25 text-slate-700 dark:text-slate-100',
    height: 'h-11',
  },
  3: {
    ring: 'ring-orange-600/70',
    block: 'bg-orange-700/20 text-orange-800 dark:text-orange-300',
    height: 'h-8',
  },
};

const PLACE_NAME: Record<number, string> = { 1: '1st place', 2: '2nd place', 3: '3rd place' };

function PodiumStep({
  place,
  entry,
  free,
  offer,
  selfId,
  className,
}: {
  place: number;
  entry: BoardEntry | null;
  free: FreeStep;
  offer: boolean;
  selfId: string | null;
  className: string;
}) {
  const tone = STEP_TONE[place]!;
  const big = place === 1;
  return (
    <li
      className={cn(
        'flex min-w-0 flex-col items-center justify-end gap-1.5 text-center',
        className,
      )}
    >
      {entry ? (
        <>
          <UserAvatar
            username={entry.name}
            src={entry.avatar.src}
            avatarCard={entry.avatar.avatarCard}
            size={big ? 64 : 48}
            className={cn('ring-2 ring-offset-2 ring-offset-[var(--panel-solid)]', tone.ring)}
          />
          {/* The tag gets its own line on phones, or it cuts the player's own name. */}
          <p className="flex w-full min-w-0 items-center justify-center gap-x-1 text-sm font-semibold text-ink max-sm:flex-col">
            <Link
              prefetch={false}
              href={profileHref(entry.userId)}
              className="max-w-full truncate hover:underline"
            >
              {entry.name}
            </Link>
            {entry.userId === selfId ? <YouTag /> : null}
          </p>
          <p className="font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-300">
            {entry.score}
          </p>
          {/* The same line the rows below show ("12 cards added"), or the top three say less. */}
          {entry.detail ? (
            <p className="w-full truncate text-[11px] leading-tight text-ink-muted">
              {entry.detail}
            </p>
          ) : null}
        </>
      ) : (
        <>
          {/* A ghost of the player who could stand here: the empty place says itself. */}
          <span
            aria-hidden
            className={cn(
              'flex items-end justify-center overflow-hidden rounded-full border-2 border-dashed border-surface-border bg-surface-sunken text-ink-muted/40',
              big ? 'h-16 w-16' : 'h-12 w-12',
            )}
          >
            <UserRound
              className={cn('translate-y-1', big ? 'h-14 w-14' : 'h-10 w-10')}
              strokeWidth={1.5}
            />
          </span>
          <p className="sr-only">Open place</p>
          <p className="text-[11px] leading-tight text-ink-muted">
            {typeof free.hint === 'function' ? free.hint(place) : free.hint}
          </p>
          {/* One button for the best free place: the same one three times says nothing more. */}
          {offer ? (
            <Link href={free.href} className="btn-ghost px-2 py-1 text-xs">
              {free.label}
            </Link>
          ) : null}
        </>
      )}
      <div
        className={cn(
          'flex w-full items-start justify-center rounded-t-lg pt-1 font-mono text-sm font-bold',
          tone.block,
          tone.height,
        )}
        aria-label={PLACE_NAME[place]}
      >
        {entry ? entry.rank : place}
      </div>
    </li>
  );
}

/** The paying top three, 2-1-3, with free steps for the places nobody holds yet. */
export function Podium({
  entries,
  free,
  selfId,
  label,
}: {
  entries: readonly BoardEntry[];
  free: FreeStep;
  selfId: string | null;
  label: string;
}) {
  const [first = null, second = null, third = null] = entries;
  const filled = Math.min(entries.length, PODIUM_SIZE);
  return (
    <ol
      aria-label={`${label} podium`}
      className="grid grid-cols-3 items-end gap-2 rounded-xl bg-gradient-to-b from-amber-400/10 to-transparent px-2 pt-3"
    >
      {/* Read order stays 1, 2, 3; the grid places 2 left and 3 right. */}
      <PodiumStep
        place={1}
        entry={first}
        free={free}
        offer={filled === 0}
        selfId={selfId}
        className="order-2"
      />
      <PodiumStep
        place={2}
        entry={second}
        free={free}
        offer={filled === 1}
        selfId={selfId}
        className="order-1"
      />
      <PodiumStep
        place={3}
        entry={third}
        free={free}
        offer={filled === 2}
        selfId={selfId}
        className="order-3"
      />
    </ol>
  );
}

/** Splits the paying top three off the list, in rank order. */
export function splitPodium(entries: readonly BoardEntry[]): {
  podium: BoardEntry[];
  rest: BoardEntry[];
} {
  const podium = entries.filter((entry) => entry.medal && entry.rank <= PODIUM_SIZE);
  const top = podium.slice(0, PODIUM_SIZE);
  const onPodium = new Set(top.map((entry) => entry.userId));
  return { podium: top, rest: entries.filter((entry) => !onPodium.has(entry.userId)) };
}

export function RankedBoard({
  label,
  entries,
  selfId,
  scope,
  friendIds,
  free,
}: {
  /** The board's name, for screen readers. */
  label: string;
  entries: readonly BoardEntry[];
  selfId: string | null;
  scope: LeaderboardScope;
  friendIds: ReadonlySet<string>;
  /** Shows the podium (Everyone only) with this offer on free steps. */
  free?: FreeStep;
}) {
  const friendsOnly = scope === 'friends';
  const shown = friendsOnly
    ? entries.filter((entry) => entry.userId === selfId || friendIds.has(entry.userId))
    : entries;

  if (friendsOnly && friendIds.size === 0) return <NoFriendsYet />;

  const { podium, rest } = free && !friendsOnly ? splitPodium(shown) : { podium: [], rest: shown };

  return (
    <div className="space-y-3">
      {free && !friendsOnly ? (
        <Podium entries={podium} free={free} selfId={selfId} label={label} />
      ) : null}
      {rest.length > 0 ? (
        <ol
          aria-label={label}
          className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border"
        >
          {rest.map((entry, index) => {
            const isSelf = selfId !== null && entry.userId === selfId;
            const previous = index > 0 ? rest[index - 1] : podium.at(-1);
            return (
              <RankRow
                key={entry.userId}
                rank={entry.rank}
                medal={entry.medal}
                name={entry.name}
                href={profileHref(entry.userId)}
                avatar={entry.avatar}
                detail={entry.detail}
                extra={entry.extra}
                score={entry.score}
                isSelf={isSelf}
                sticky={isSelf}
                gapBefore={previous !== undefined && entry.rank - previous.rank > 1}
              />
            );
          })}
        </ol>
      ) : friendsOnly ? (
        <p className="rounded-lg bg-surface-sunken px-4 py-6 text-center text-sm text-ink-muted ring-1 ring-surface-border">
          None of your friends is on this board yet.
        </p>
      ) : null}
    </div>
  );
}

function NoFriendsYet() {
  return (
    <div className="space-y-3 rounded-lg bg-surface-sunken px-4 py-8 text-center ring-1 ring-surface-border">
      <p className="text-sm text-ink-muted">Add friends to compare your scores.</p>
      <Link href="/friends" className="btn-primary">
        <UserPlus className="h-4 w-4" aria-hidden />
        Find friends
      </Link>
    </div>
  );
}
