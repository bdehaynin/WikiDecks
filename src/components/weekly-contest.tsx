'use client';

/**
 * components/weekly-contest.tsx
 * ---------------------------------------------------------------------------
 * The Theme contest, one of the two weekly races on the leaderboard's Weekly
 * tab: this week's theme, the podium and ranking, last week's prize, and the
 * prize table and points per rarity behind "How it works". Rules live in
 * `lib/contests.ts`.
 */

import Link from 'next/link';
import { CalendarClock, Clock, Flame, Sparkles } from 'lucide-react';

import type { WeeklyContestBoard } from '@/lib/api-client';
import {
  CONTEST_MIN_POINTS,
  CONTEST_PACK_RANKS,
  CONTEST_PARTICIPATION_PRIZE,
  CONTEST_PODIUM_PRIZES,
  CONTEST_POINTS_BY_RARITY,
  CONTEST_TOP_TEN_PRIZE,
  type ContestPrize,
} from '@/lib/contests';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import {
  earnsMedal,
  formatTimeLeft,
  paidPodiumCount,
  PODIUM_SIZE,
  type LeaderboardScope,
} from '@/lib/leaderboard-hints';
import { RARITY_CHIP } from '@/lib/rarity-styles';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';

import { RankedBoard, type BoardEntry } from './ranked-board';
import { BoardRules } from './rank-row';

export function packSummary(prize: ContestPrize): string {
  if (prize.pack.length === 0) return `${formatNumber(prize.coins)} coins`;
  const best = RARITY_LABELS[prize.pack[0]!];
  return `${formatNumber(prize.coins)} coins + ${prize.pack.length}-card pack (${best} inside)`;
}

/** "Only 2 players have 10+ points...": shown while a paying podium place is open. */
export function contestOpportunity(contest: WeeklyContestBoard): string | null {
  const paid = paidPodiumCount(contest.players, CONTEST_MIN_POINTS);
  if (paid >= PODIUM_SIZE) return null;
  const me = contest.me;
  if (me && earnsMedal(me.rank, me.score, CONTEST_MIN_POINTS)) return null;
  const prize = CONTEST_PODIUM_PRIZES[paid];
  if (!prize) return null;
  const min = formatNumber(CONTEST_MIN_POINTS);
  if (paid === 0) {
    return `Nobody has ${min} points yet in the Theme contest, so the whole podium is open: ${min} points wins ${packSummary(prize)}.`;
  }
  const who = paid === 1 ? 'Only 1 player has' : `Only ${paid} players have`;
  return `${who} ${min}+ points in the Theme contest, so a podium spot is still open: ${min} points wins at least ${packSummary(prize)}.`;
}

function rankTone(rank: number): string {
  if (rank === 1) return 'text-amber-700 dark:text-amber-300';
  if (rank === 2) return 'text-ink-secondary';
  if (rank === 3) return 'text-amber-600';
  return 'text-slate-500';
}

export function ThemeContest({
  contest,
  selfId,
  scope,
  friendIds,
}: {
  contest: WeeklyContestBoard;
  selfId: string | null;
  scope: LeaderboardScope;
  friendIds: ReadonlySet<string>;
}) {
  const { theme, lastWeek } = contest;
  const trending = theme.kind === 'trending';
  const everyone = scope === 'everyone';
  const opportunity = everyone ? contestOpportunity(contest) : null;
  const entries: BoardEntry[] = contest.players.map((player) => ({
    userId: player.userId,
    rank: player.rank,
    medal: earnsMedal(player.rank, player.score, CONTEST_MIN_POINTS),
    name: player.username,
    avatar: { src: player.avatar, avatarCard: player.avatarCard },
    detail: `${formatNumber(player.cards)} new card${player.cards === 1 ? '' : 's'}`,
    score: formatNumber(player.score),
  }));

  return (
    <section
      id="contest"
      className="panel scroll-mt-24 space-y-3 p-4"
      aria-labelledby="contest-title"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
            {trending ? (
              <Flame className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
            )}
            Theme contest
          </p>
          <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
            <Clock className="h-3.5 w-3.5" aria-hidden />
            Ends in {formatTimeLeft(contest.endsInMs)}
          </span>
        </div>
        <h2 id="contest-title" className="text-lg font-bold tracking-tight text-ink">
          {theme.name}
        </h2>
        <p className="text-sm text-ink-secondary">{theme.blurb}</p>
      </div>

      {lastWeek && everyone ? (
        <div
          role="status"
          className="space-y-1.5 rounded-lg bg-emerald-400/10 px-3 py-2 text-xs text-emerald-700 ring-1 ring-inset ring-emerald-400/30 dark:text-emerald-300"
        >
          <p>
            Last week ({lastWeek.themeName}) you finished #{formatNumber(lastWeek.rank)} with{' '}
            {formatNumber(lastWeek.score)} points
            {lastWeek.coins > 0 ? ` and won ${formatNumber(lastWeek.coins)} WikiCoins` : ''}
            {lastWeek.prizeCards.length > 0 ? ' and these cards:' : '.'}
          </p>
          {lastWeek.prizeCards.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {lastWeek.prizeCards.map((card) => (
                <li key={card.id}>
                  <Link
                    href={`/card/${card.id}`}
                    className={cn(
                      'inline-block rounded-full px-2 py-0.5 text-[11px] font-medium',
                      RARITY_CHIP[card.rarity],
                    )}
                  >
                    {card.displayTitle}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {opportunity ? (
        <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-400/30 dark:text-amber-200">
          {opportunity}
        </p>
      ) : null}

      <RankedBoard
        label="Theme contest"
        entries={entries}
        selfId={selfId}
        scope={scope}
        friendIds={friendIds}
        free={{
          hint: `Reach ${formatNumber(CONTEST_MIN_POINTS)} points`,
          href: '/pack',
          label: 'Open packs',
        }}
        empty={
          <p className="rounded-lg bg-surface-sunken px-4 py-6 text-center text-sm text-ink-muted ring-1 ring-surface-border">
            Nobody has scored yet this week. Be the first.
          </p>
        }
      />

      <BoardRules
        summary={`Collect the most new ${trending ? 'trending' : theme.name} cards before Monday 00:00 UTC. Rarer cards score more.`}
      >
        <p>
          Each card counts once, the first time it joins your collection. Cards from packs,
          auctions, trades and crafting all count. Copies of a card you owned before Monday
          don&apos;t.
          {trending && contest.trendingCards !== null
            ? ` ${formatNumber(contest.trendingCards)} trending articles are cards so far.`
            : ''}
        </p>
        <ul className="flex flex-wrap gap-1.5" aria-label="Points per new card">
          {RARITY_TIERS.map((tier) => (
            <li
              key={tier}
              className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', RARITY_CHIP[tier])}
            >
              {RARITY_LABELS[tier]} {CONTEST_POINTS_BY_RARITY[tier]}
            </li>
          ))}
        </ul>
        <ul className="space-y-1" aria-label="Prizes, paid every Monday">
          {CONTEST_PODIUM_PRIZES.map((prize, index) => (
            <li key={index} className="flex items-start justify-between gap-3">
              <span className={cn('font-semibold', rankTone(index + 1))}>#{index + 1}</span>
              <span className="text-right">{packSummary(prize)}</span>
            </li>
          ))}
          <li className="flex items-start justify-between gap-3">
            <span className="font-semibold text-slate-500">#4 to #{CONTEST_PACK_RANKS}</span>
            <span className="text-right">{packSummary(CONTEST_TOP_TEN_PRIZE)}</span>
          </li>
          <li className="flex items-start justify-between gap-3">
            <span className="font-semibold text-slate-500">
              Everyone with {formatNumber(CONTEST_MIN_POINTS)}+ points
            </span>
            <span className="text-right">{packSummary(CONTEST_PARTICIPATION_PRIZE)}</span>
          </li>
        </ul>
        <p>
          Prize packs hold cards from the week&apos;s theme, picked from ones you don&apos;t own yet
          when possible, and go straight to your collection.
        </p>
      </BoardRules>

      <p className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
        <CalendarClock className="h-3.5 w-3.5" aria-hidden />
        Next week: <strong className="text-ink-secondary">{contest.next.name}</strong>
      </p>
    </section>
  );
}
