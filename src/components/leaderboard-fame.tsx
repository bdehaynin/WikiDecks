'use client';

/**
 * components/leaderboard-fame.tsx
 * ---------------------------------------------------------------------------
 * The Hall of Fame tab. It opens on this season: the power of the cards
 * added this UTC month, so every month is a fresh race a new player can win.
 * "All time" keeps the old board (every card owned plus a bounty per win).
 * Players gone for 60 days sit apart as Legends.
 */

import type { ReactNode } from 'react';
import { Award, Clock, Loader2, Trophy } from 'lucide-react';

import type { HallOfFamePlayer, HallOfFame } from '@/lib/server/guilds';
import { formatCount, formatNumber } from '@/lib/format';
import { DUEL_WIN_SCORE_POINTS } from '@/lib/guilds';
import {
  earnsMedal,
  formatTimeLeft,
  HALL_OF_FAME_ACTIVE_DAYS,
  type LeaderboardScope,
} from '@/lib/leaderboard-hints';

import { RankedBoard, type BoardEntry } from './ranked-board';
import { BoardRules, profileHref, RankRow } from './rank-row';

export type FamePeriod = HallOfFame['period'];

function achievementsBadge(player: HallOfFamePlayer): ReactNode {
  const count = player.achievements.length;
  if (count === 0) return null;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-amber-700 dark:text-amber-300"
      title={formatCount(count, 'achievement')}
    >
      <Award className="h-3 w-3" aria-hidden />
      {count}
    </span>
  );
}

function fameDetail(player: HallOfFamePlayer, period: FamePeriod): string {
  const cards =
    period === 'season'
      ? `${formatCount(player.cardCount, 'card')} added`
      : formatCount(player.cardCount, 'card');
  return player.duelsWon > 0 ? `${cards} · ${formatCount(player.duelsWon, 'battle')} won` : cards;
}

function fameEntry(player: HallOfFamePlayer, period: FamePeriod): BoardEntry {
  const rank = player.rank ?? 0;
  return {
    userId: player.userId,
    rank,
    medal: earnsMedal(rank, player.score, 1),
    name: player.username,
    avatar: { src: player.avatar, avatarCard: player.avatarCard },
    detail: fameDetail(player, period),
    extra: achievementsBadge(player),
    score: formatNumber(player.score),
  };
}

/** "December 2026" → "December". */
function monthName(label: string): string {
  return label.split(' ')[0] ?? label;
}

export function FameTab({
  fame,
  period,
  seasonLabel,
  onPeriod,
  loading,
  error,
  selfId,
  scope,
  friendIds,
  now = Date.now(),
}: {
  fame: HallOfFame | null;
  period: FamePeriod;
  /** Known before the season board loads, for the toggle's label. */
  seasonLabel: string | null;
  onPeriod: (period: FamePeriod) => void;
  loading: boolean;
  error: string | null;
  selfId: string | null;
  scope: LeaderboardScope;
  friendIds: ReadonlySet<string>;
  now?: number;
}) {
  const label = fame?.seasonLabel ?? seasonLabel;
  const options: Array<[FamePeriod, string]> = [
    ['season', label ? `This season (${monthName(label)})` : 'This season'],
    ['all', 'All time'],
  ];
  const legends = (fame?.legends ?? []).filter(
    (player) => scope === 'everyone' || friendIds.has(player.userId),
  );

  return (
    <section className="panel space-y-3 p-4" aria-labelledby="fame-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="fame-title"
          className="inline-flex items-center gap-2 text-sm font-semibold text-ink"
        >
          <Trophy className="h-4 w-4 text-amber-400" aria-hidden />
          Hall of Fame
        </h2>
        {fame?.endsAt ? (
          <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
            <Clock className="h-3.5 w-3.5" aria-hidden />
            Resets in {formatTimeLeft(Date.parse(fame.endsAt) - now)}
          </span>
        ) : null}
      </div>

      <div
        role="group"
        aria-label="Hall of Fame period"
        className="inline-flex rounded-lg bg-surface-sunken p-1 ring-1 ring-inset ring-surface-border"
      >
        {options.map(([value, text]) => (
          <button
            key={value}
            type="button"
            aria-pressed={period === value}
            onClick={() => onPeriod(value)}
            className={
              period === value
                ? 'rounded-md bg-surface px-3 py-1.5 text-xs font-semibold text-ink shadow-sm'
                : 'rounded-md px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-ink'
            }
          >
            {text}
          </button>
        ))}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : loading || !fame ? (
        <div className="flex h-32 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">Loading the Hall of Fame</span>
        </div>
      ) : (
        <>
          <RankedBoard
            label="Hall of Fame"
            entries={fame.players.map((player) => fameEntry(player, fame.period))}
            selfId={selfId}
            scope={scope}
            friendIds={friendIds}
            free={{
              hint: fame.period === 'season' ? 'Add cards this month' : 'Grow your collection',
              href: '/pack',
              label: 'Open packs',
            }}
            empty={
              <p className="rounded-lg bg-surface-sunken px-4 py-6 text-center text-sm text-ink-muted ring-1 ring-surface-border">
                {fame.period === 'season'
                  ? 'Nobody has added a card this month yet.'
                  : 'No players ranked yet.'}
              </p>
            }
          />
          {legends.length > 0 ? (
            <details className="rounded-lg bg-surface-sunken ring-1 ring-surface-border">
              <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium text-ink-secondary">
                Legends ({formatNumber(legends.length)})
              </summary>
              <p className="px-3 pb-2 text-xs text-ink-muted">
                Players who have not visited in {HALL_OF_FAME_ACTIVE_DAYS} days. They rejoin the
                ranking when they come back.
              </p>
              <ul className="divide-y divide-surface-border border-t border-surface-border">
                {legends.map((player) => (
                  <RankRow
                    key={player.userId}
                    rank={null}
                    name={player.username}
                    href={profileHref(player.userId)}
                    avatar={{ src: player.avatar, avatarCard: player.avatarCard }}
                    detail={fameDetail(player, fame.period)}
                    extra={achievementsBadge(player)}
                    score={formatNumber(player.score)}
                    isSelf={player.userId === selfId}
                  />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}

      {period === 'season' ? (
        <BoardRules summary="The power of the cards you add this month. Everyone starts again on the 1st.">
          <p>
            Each card added this month (packs, auctions, trades, crafting) scores its ATK + DEF + a
            rarity bonus. Switch to All time for the never-ending board.
          </p>
        </BoardRules>
      ) : (
        <BoardRules summary="Your all-time score. It never resets.">
          <p>
            The power of every card you own (ATK + DEF + a rarity bonus), plus{' '}
            {formatNumber(DUEL_WIN_SCORE_POINTS)} per battle won.
          </p>
        </BoardRules>
      )}
    </section>
  );
}
