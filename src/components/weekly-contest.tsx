'use client';

/**
 * components/weekly-contest.tsx
 * ---------------------------------------------------------------------------
 * The weekly themed contest panel on the leaderboard: this week's theme,
 * the ranking, the viewer's standing, last week's prize and the prize table.
 * Rules live in `lib/contests.ts`.
 */

import Link from 'next/link';
import { CalendarClock, Clock, Flame, Gift, Package, Sparkles } from 'lucide-react';

import type { WeeklyContestBoard } from '@/lib/api-client';
import {
  CONTEST_MIN_POINTS,
  CONTEST_PACK_RANKS,
  CONTEST_PARTICIPATION_PRIZE,
  CONTEST_PODIUM_PRIZES,
  CONTEST_POINTS_BY_RARITY,
  CONTEST_TOP_TEN_PRIZE,
  contestPrize,
  type ContestPrize,
} from '@/lib/contests';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { RARITY_CHIP } from '@/lib/rarity-styles';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';

import { earnsMedal, paidPodiumCount, PODIUM_SIZE } from '@/lib/leaderboard-hints';

import { profileHref, RankRow } from './rank-row';

function formatEnds(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

function packSummary(prize: ContestPrize): string {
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
    return `Nobody has ${min} points yet this week, so the whole podium is open: ${min} points wins ${packSummary(prize)}.`;
  }
  const who = paid === 1 ? 'Only 1 player has' : `Only ${paid} players have`;
  return `${who} ${min}+ points this week, so a podium spot is still open: ${min} points wins at least ${packSummary(prize)}.`;
}

function rankTone(rank: number): string {
  if (rank === 1) return 'text-amber-700 dark:text-amber-300';
  if (rank === 2) return 'text-ink-secondary';
  if (rank === 3) return 'text-amber-600';
  return 'text-slate-500';
}

export function WeeklyContest({
  contest,
  selfId,
}: {
  contest: WeeklyContestBoard;
  selfId: string | null;
}) {
  const { theme, me, lastWeek } = contest;
  const trending = theme.kind === 'trending';
  const myPrize = me ? contestPrize(me.rank, me.score) : null;
  const opportunity = contestOpportunity(contest);

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className="panel space-y-4 p-4" aria-label="Weekly contest">
        <div className="space-y-2 rounded-xl bg-gradient-to-br from-amber-400/15 via-transparent to-blue-500/10 p-4 ring-1 ring-inset ring-amber-400/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              {trending ? (
                <Flame className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
              )}
              This week&apos;s contest
            </p>
            <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
              <Clock className="h-3.5 w-3.5" aria-hidden />
              Ends in {formatEnds(contest.endsInMs)}
            </span>
          </div>
          <h2 className="text-xl font-bold tracking-tight text-ink">{theme.name}</h2>
          <p className="text-sm text-ink-secondary">{theme.blurb}</p>
          <p className="text-xs text-ink-muted">
            Collect the most new {trending ? 'trending' : theme.name} cards before Monday 00:00 UTC.
            Each card counts once, the first time it joins your collection, and rarer cards score
            more.
            {trending && contest.trendingCards !== null
              ? ` ${formatNumber(contest.trendingCards)} trending articles are cards so far.`
              : ''}
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Link href="/pack" className="btn-primary">
              <Package className="h-4 w-4" aria-hidden />
              Open packs
            </Link>
            <Link href="/auctions" className="btn-ghost">
              Browse auctions
            </Link>
          </div>
        </div>

        {lastWeek ? (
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

        {selfId && me ? (
          <p className="rounded-lg bg-blue-500/10 px-3 py-2 text-xs text-ink-secondary ring-1 ring-inset ring-blue-500/30">
            You are <strong className="text-ink">#{formatNumber(me.rank)}</strong> of{' '}
            {formatNumber(me.total)} with{' '}
            <strong className="text-ink">{formatNumber(me.score)}</strong> points from{' '}
            {formatNumber(me.cards)} new card{me.cards === 1 ? '' : 's'}.{' '}
            {myPrize && myPrize.coins > 0
              ? `If the contest ended now you would win ${packSummary(myPrize)}.`
              : `Reach ${formatNumber(CONTEST_MIN_POINTS)} points to win a prize.`}
          </p>
        ) : selfId ? (
          <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs text-ink-muted ring-1 ring-inset ring-surface-border">
            No {trending ? 'trending' : theme.name} cards yet this week. Open a pack or win an
            auction to get on the board.
          </p>
        ) : (
          <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs text-ink-muted ring-1 ring-inset ring-surface-border">
            <Link href="/login" className="font-semibold text-ink underline">
              Sign in
            </Link>{' '}
            to enter. Every player takes part automatically.
          </p>
        )}

        {opportunity ? (
          <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-400/30 dark:text-amber-200">
            {opportunity}
          </p>
        ) : null}

        {contest.players.length > 0 ? (
          <ol className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
            {contest.players.map((player, index) => (
              <RankRow
                key={player.userId}
                rank={player.rank}
                medal={earnsMedal(player.rank, player.score, CONTEST_MIN_POINTS)}
                name={player.username}
                href={profileHref(player.userId)}
                avatar={{ src: player.avatar, avatarCard: player.avatarCard }}
                detail={`${formatNumber(player.cards)} new card${player.cards === 1 ? '' : 's'}`}
                score={formatNumber(player.score)}
                isSelf={selfId !== null && selfId === player.userId}
                gapBefore={index > 0 && player.rank - (contest.players[index - 1]?.rank ?? 0) > 1}
              />
            ))}
          </ol>
        ) : (
          <div className="rounded-lg bg-surface-sunken px-4 py-10 text-center ring-1 ring-surface-border">
            <p className="text-sm text-ink-muted">Nobody has scored yet this week. Be the first.</p>
          </div>
        )}
      </section>

      <aside className="space-y-4">
        <section className="panel space-y-3 p-4" aria-label="Contest prizes">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
            <Gift className="h-4 w-4 text-amber-400" aria-hidden />
            Prizes, paid every Monday
          </h3>
          <ul className="space-y-1.5 text-xs text-ink-secondary">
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
          <p className="text-[11px] text-slate-500">
            Prize packs hold cards from the week&apos;s theme, picked from ones you don&apos;t own
            yet when possible, and go straight to your collection.
          </p>
        </section>

        <section className="panel space-y-3 p-4" aria-label="Contest points">
          <h3 className="text-sm font-semibold text-ink">Points per new card</h3>
          <ul className="flex flex-wrap gap-1.5">
            {RARITY_TIERS.map((tier) => (
              <li
                key={tier}
                className={cn(
                  'rounded-full px-2 py-0.5 text-[11px] font-medium',
                  RARITY_CHIP[tier],
                )}
              >
                {RARITY_LABELS[tier]} {CONTEST_POINTS_BY_RARITY[tier]}
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-slate-500">
            Cards from packs, auctions, trades and crafting all count. Copies of a card you owned
            before Monday don&apos;t.
          </p>
        </section>

        <p className="inline-flex items-center gap-1.5 px-1 text-xs text-ink-muted">
          <CalendarClock className="h-3.5 w-3.5" aria-hidden />
          Next week: <strong className="text-ink-secondary">{contest.next.name}</strong>
        </p>
      </aside>
    </div>
  );
}
