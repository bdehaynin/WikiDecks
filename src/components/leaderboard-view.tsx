'use client';

/**
 * components/leaderboard-view.tsx
 * ---------------------------------------------------------------------------
 * Public rankings. Four tabs:
 *
 * - "This week": the weekly players board (points for what you did this
 *   week, reset every Monday, with rewards) beside the weekly guild board.
 * - "Weekly contest": this week's themed contest (`lib/contests.ts`),
 *   opened directly with `/leaderboard#contest`.
 * - "Hall of Fame": the all-time board (collection power plus duel-win
 *   bounty, never resets).
 * - "Battle ladder": this month's ranked Wiki Battle ratings (opened
 *   directly with `/leaderboard#ladder`).
 *
 * No session gate - rankings are readable signed out. When signed in, the
 * caller's own row is highlighted and their standing, projected reward and
 * last week's result are shown.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Award, Clock, Gift, Loader2, Medal, Swords, Trophy, Users } from 'lucide-react';

import {
  errorMessage,
  getLeaderboard,
  type LeaderboardResponse,
  type WeeklyPlayerBoard,
} from '@/lib/api-client';
import { DUEL_WIN_SCORE_POINTS, GIFT_POINTS_BY_RARITY, GUILD_WIN_POINTS } from '@/lib/guilds';
import {
  WEEKLY_PLAYER_MIN_POINTS,
  WEEKLY_PLAYER_PARTICIPATION_REWARD,
  WEEKLY_PLAYER_TOP_PERCENT_REWARD,
  WEEKLY_PLAYER_TOP_REWARDS,
} from '@/lib/weekly-board';
import { formatCount, formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { BattleLadderBoard } from './battle-ladder';
import { RecentBattlesPanel } from './recent-battles';
import { UserAvatar } from './user-avatar';
import { WeeklyContest } from './weekly-contest';

type Tab = 'week' | 'contest' | 'fame' | 'ladder';

function rankMedal(rank: number): string | null {
  if (rank === 1) return 'text-amber-700 dark:text-amber-300';
  if (rank === 2) return 'text-ink-secondary';
  if (rank === 3) return 'text-amber-600';
  return null;
}

/** "3d 4h", "5h 20m" or "12m" until the weekly reset. */
export function formatReset(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

function RankCell({ rank }: { rank: number }) {
  const medal = rankMedal(rank);
  return (
    <span
      className={cn(
        'flex w-7 shrink-0 items-center justify-center font-mono text-sm font-bold tabular-nums',
        medal ?? 'text-slate-500',
      )}
      aria-label={`Rank ${rank}`}
    >
      {medal ? <Medal className="h-4 w-4" aria-hidden /> : rank}
    </span>
  );
}

export function LeaderboardView() {
  const { data: session } = useSession();
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  const [tab, setTab] = useState<Tab>('week');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const selfId = session?.user?.id ?? null;

  useEffect(() => {
    if (window.location.hash === '#ladder') setTab('ladder');
    if (window.location.hash === '#contest') setTab('contest');
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getLeaderboard()
      .then((result) => {
        if (!cancelled) setBoard(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorMessage(cause, 'Could not load the leaderboard.'));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (isLoading) {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Loading leaderboard</span>
      </div>
    );
  }

  if (error || !board) {
    return (
      <p
        role="alert"
        className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
      >
        {error ?? 'Could not load the leaderboard.'}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Leaderboard" className="flex flex-wrap gap-2">
        {(
          [
            ['week', 'This week'],
            ['contest', 'Weekly contest'],
            ['fame', 'Hall of Fame'],
            ['ladder', 'Battle ladder'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={tab === value ? 'btn-primary' : 'btn-ghost'}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'week' ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          {board.weekly ? (
            <WeeklyPlayers weekly={board.weekly} selfId={selfId} />
          ) : (
            <section className="panel space-y-3 p-4" aria-label="Weekly players">
              <EmptyBoard label="The weekly board is unavailable right now. Please try again soon." />
            </section>
          )}
          <GuildsBoard guilds={board.guilds} />
        </div>
      ) : tab === 'contest' ? (
        board.contest ? (
          <WeeklyContest contest={board.contest} selfId={selfId} />
        ) : (
          <section className="panel space-y-3 p-4" aria-label="Weekly contest">
            <EmptyBoard label="The weekly contest is unavailable right now. Please try again soon." />
          </section>
        )
      ) : tab === 'fame' ? (
        <HallOfFame players={board.players} selfId={selfId} />
      ) : (
        <div className="space-y-6">
          {board.ladder ? (
            <BattleLadderBoard ladder={board.ladder} selfId={selfId} />
          ) : (
            <section className="panel space-y-3 p-4" aria-label="Wiki Battle ladder">
              <EmptyBoard label="The battle ladder is unavailable right now. Please try again soon." />
            </section>
          )}
          <RecentBattlesPanel selfId={selfId} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// This week: players
// ---------------------------------------------------------------------------

function WeeklyPlayers({ weekly, selfId }: { weekly: WeeklyPlayerBoard; selfId: string | null }) {
  const { me, lastWeek } = weekly;
  return (
    <section className="panel space-y-3 p-4" aria-label="Weekly players">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
          <Trophy className="h-4 w-4 text-amber-400" aria-hidden />
          Top players this week
        </h2>
        <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
          <Clock className="h-3.5 w-3.5" aria-hidden />
          Resets in {formatReset(weekly.resetInMs)}
        </span>
      </div>

      {lastWeek ? (
        <p
          role="status"
          className="rounded-lg bg-emerald-400/10 px-3 py-2 text-xs text-emerald-700 ring-1 ring-inset ring-emerald-400/30 dark:text-emerald-300"
        >
          Last week you finished #{formatNumber(lastWeek.rank)} with {formatNumber(lastWeek.score)}{' '}
          points
          {lastWeek.coins > 0 ? ` and earned ${formatNumber(lastWeek.coins)} WikiCoins.` : '.'}
        </p>
      ) : null}

      {selfId && me ? (
        <p className="rounded-lg bg-blue-500/10 px-3 py-2 text-xs text-ink-secondary ring-1 ring-inset ring-blue-500/30">
          You are <strong className="text-ink">#{formatNumber(me.rank)}</strong> of{' '}
          {formatNumber(me.total)} with{' '}
          <strong className="text-ink">{formatNumber(me.score)}</strong> points
          {me.pointsToNextRank !== null
            ? `, ${formatNumber(me.pointsToNextRank)} to pass the next player`
            : ', in the lead'}
          .{' '}
          {me.projectedCoins > 0
            ? `If the week ended now you would earn ${formatNumber(me.projectedCoins)} WikiCoins.`
            : `Reach ${formatNumber(WEEKLY_PLAYER_MIN_POINTS)} points to earn a reward.`}
        </p>
      ) : selfId ? (
        <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs text-ink-muted ring-1 ring-inset ring-surface-border">
          No points yet this week. Win a duel, sell at auction or gift a card to get on the board;{' '}
          {formatNumber(WEEKLY_PLAYER_MIN_POINTS)} points earns a reward.
        </p>
      ) : null}

      {weekly.players.length > 0 ? (
        <ol className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
          {weekly.players.map((player, index) => {
            const isSelf = selfId !== null && selfId === player.userId;
            const gap = index > 0 && player.rank - (weekly.players[index - 1]?.rank ?? 0) > 1;
            return (
              <li key={player.userId}>
                {gap ? (
                  <p aria-hidden className="py-0.5 text-center text-xs text-slate-600">
                    ...
                  </p>
                ) : null}
                <div
                  className={cn(
                    'flex items-center gap-3 px-3 py-2',
                    isSelf && 'rounded-lg bg-blue-500/10 ring-1 ring-inset ring-blue-500/40',
                  )}
                >
                  <RankCell rank={player.rank} />
                  <UserAvatar
                    username={player.username}
                    src={player.avatar}
                    avatarCard={player.avatarCard}
                  />
                  <p className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-sm text-ink-body">
                    {player.username}
                    {isSelf ? (
                      <span className="rounded-full bg-blue-500/20 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                        You
                      </span>
                    ) : null}
                  </p>
                  <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                    {formatNumber(player.score)}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <EmptyBoard label="Nobody has scored yet this week. Be the first." />
      )}

      <div className="space-y-1.5 text-xs text-slate-500">
        <p className="inline-flex items-start gap-1.5">
          <Swords className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Points for what you do this week: {formatNumber(GUILD_WIN_POINTS)} per duel won, 1 per
          WikiCoin earned from auction sales, and {formatNumber(GIFT_POINTS_BY_RARITY.COMMON)} to{' '}
          {formatNumber(GIFT_POINTS_BY_RARITY.LEGENDARY)} per gifted card by rarity. What you own
          does not count, so anyone can climb.
        </p>
        <p className="inline-flex items-start gap-1.5">
          <Gift className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Paid in WikiCoins every Monday: {WEEKLY_PLAYER_TOP_REWARDS.map(formatNumber).join(
            ' / ',
          )}{' '}
          for the podium, {formatNumber(WEEKLY_PLAYER_TOP_PERCENT_REWARD)} for the rest of the top
          10%, and {formatNumber(WEEKLY_PLAYER_PARTICIPATION_REWARD)} for everyone with{' '}
          {formatNumber(WEEKLY_PLAYER_MIN_POINTS)}+ points.
        </p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// This week: guilds
// ---------------------------------------------------------------------------

function GuildsBoard({ guilds }: { guilds: LeaderboardResponse['guilds'] }) {
  return (
    <section className="panel space-y-3 p-4" aria-label="Top guilds">
      <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
        <Users className="h-4 w-4 text-blue-400" aria-hidden />
        Top guilds this week
      </h2>
      {guilds.length > 0 ? (
        <ol className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
          {guilds.map((guild, index) => (
            <li key={guild.guildId} className="flex items-center gap-3 px-3 py-2">
              <RankCell rank={index + 1} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink-body">{guild.name}</p>
                <p className="text-[11px] tabular-nums text-slate-500">
                  {formatNumber(guild.memberCount)} {guild.memberCount === 1 ? 'member' : 'members'}{' '}
                  · {formatNumber(guild.cardCount)} {guild.cardCount === 1 ? 'card' : 'cards'}
                </p>
              </div>
              <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                {formatNumber(guild.score)}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <div className="space-y-2">
          <EmptyBoard label="No guilds ranked yet." />
          <Link href="/guilds" className="btn-primary w-full">
            <Users className="h-4 w-4" aria-hidden />
            Browse guilds
          </Link>
        </div>
      )}
      <p className="inline-flex items-start gap-1.5 text-xs text-slate-500">
        <Swords className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        Guilds score what their members do this week: {formatNumber(GUILD_WIN_POINTS)} per duel win,
        auction income and gifted cards. Resets every Monday at 00:00 UTC; the top three guilds with
        at least 3 players pay every player who scored for them that week.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Hall of Fame
// ---------------------------------------------------------------------------

function HallOfFame({
  players,
  selfId,
}: {
  players: LeaderboardResponse['players'];
  selfId: string | null;
}) {
  return (
    <section className="panel space-y-3 p-4" aria-label="Hall of Fame">
      <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
        <Trophy className="h-4 w-4 text-amber-400" aria-hidden />
        Hall of Fame
      </h2>
      {players.length > 0 ? (
        <ol className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
          {players.map((player, index) => {
            const isSelf = selfId !== null && selfId === player.userId;
            return (
              <li
                key={player.userId}
                className={cn(
                  'flex items-center gap-3 px-3 py-2',
                  isSelf && 'rounded-lg bg-blue-500/10 ring-1 ring-inset ring-blue-500/40',
                )}
              >
                <RankCell rank={index + 1} />
                <UserAvatar
                  username={player.username}
                  src={player.avatar}
                  avatarCard={player.avatarCard}
                />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 truncate text-sm text-ink-body">
                    {player.username}
                    {isSelf ? (
                      <span className="rounded-full bg-blue-500/20 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                        You
                      </span>
                    ) : null}
                    {player.achievements.length > 0 ? (
                      <span
                        className="inline-flex items-center gap-0.5 text-[11px] text-amber-700 dark:text-amber-300"
                        title={`${player.achievements.length} achievement${player.achievements.length === 1 ? '' : 's'}`}
                      >
                        <Award className="h-3 w-3" aria-hidden />
                        {player.achievements.length}
                      </span>
                    ) : null}
                  </p>
                  <p className="text-[11px] tabular-nums text-slate-500">
                    {formatCount(player.cardCount, 'card')} · {formatCount(player.duelsWon, 'duel')}{' '}
                    won
                  </p>
                </div>
                <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                  {formatNumber(player.score)}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <EmptyBoard label="No players ranked yet." />
      )}
      <p className="inline-flex items-start gap-1.5 text-xs text-slate-500">
        <Swords className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        All-time score = the power of every card you own plus {formatNumber(
          DUEL_WIN_SCORE_POINTS,
        )}{' '}
        per duel won. It never resets, and it is also your player level.
      </p>
    </section>
  );
}

function EmptyBoard({ label }: { label: string }) {
  return (
    <div className="rounded-lg bg-surface-sunken px-4 py-10 text-center ring-1 ring-surface-border">
      <p className="text-sm text-ink-muted">{label}</p>
    </div>
  );
}
