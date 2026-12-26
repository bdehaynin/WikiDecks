'use client';

/**
 * components/leaderboard-weekly.tsx
 * ---------------------------------------------------------------------------
 * The leaderboard's Weekly tab. Both weekly races sit side by side under one
 * clear name each, so nobody wonders which "weekly" board pays what:
 *
 * - "Your week": where the viewer stands in both races, the next reward and
 *   the one move that pays most right now, with the time left;
 * - "Battle race": points for what you do this week (`lib/weekly-board.ts`);
 * - "Theme contest": new cards of this week's theme (`lib/contests.ts`);
 * - the guild board, listing only guilds that can win the weekly reward.
 */

import Link from 'next/link';
import { Clock, Package, Swords, Users } from 'lucide-react';

import type {
  LeaderboardGuild,
  WeeklyContestBoard,
  WeeklyLeaderboard,
  WeeklyPlayerBoard,
} from '@/lib/api-client';
import { contestPrize, type ContestPrize } from '@/lib/contests';
import { formatCount, formatNumber } from '@/lib/format';
import {
  BOT_WIN_GUILD_POINTS,
  GIFT_POINTS_BY_RARITY,
  GUILD_WIN_POINTS,
  WEEKLY_REWARD_MIN_PLAYERS,
} from '@/lib/guilds';
import {
  earnsMedal,
  formatTimeLeft,
  paidPodiumCount,
  PODIUM_SIZE,
  pointsToPass,
  type LeaderboardScope,
} from '@/lib/leaderboard-hints';
import {
  WEEKLY_PLAYER_MIN_POINTS,
  WEEKLY_PLAYER_PARTICIPATION_REWARD,
  WEEKLY_PLAYER_TOP_PERCENT_REWARD,
  WEEKLY_PLAYER_TOP_REWARDS,
} from '@/lib/weekly-board';

import { RankedBoard, type BoardEntry } from './ranked-board';
import { BoardRules, RankRow } from './rank-row';
import { contestOpportunity, ThemeContest } from './weekly-contest';
import { WikicoinIcon } from './wikicoin-icon';

/** How battle wins score this week, shared by the Battle race and guild boards. */
function battlePointsText(): string {
  return `${formatNumber(GUILD_WIN_POINTS)} per Wiki Battle won against another player, ${formatNumber(
    BOT_WIN_GUILD_POINTS,
  )} per quick match won`;
}

/** "Only 1 player has reached 250 points...": shown while a paying podium place is open. */
export function weeklyOpportunity(weekly: WeeklyPlayerBoard): string | null {
  const paid = paidPodiumCount(weekly.players, WEEKLY_PLAYER_MIN_POINTS);
  if (paid >= PODIUM_SIZE) return null;
  const me = weekly.me;
  if (me && earnsMedal(me.rank, me.score, WEEKLY_PLAYER_MIN_POINTS)) return null;
  const min = formatNumber(WEEKLY_PLAYER_MIN_POINTS);
  const reward = formatNumber(WEEKLY_PLAYER_TOP_REWARDS[paid] ?? 0);
  if (paid === 0) {
    return `Nobody has reached ${min} points yet in the Battle race, so the whole podium is open: ${min} points wins ${reward} WikiCoins.`;
  }
  const who = paid === 1 ? 'Only 1 player has' : `Only ${paid} players have`;
  return `${who} reached ${min} points in the Battle race, so a podium spot is still open: ${min} points wins at least ${reward} WikiCoins.`;
}

export type WeekMove = 'packs' | 'battle';

/**
 * The one thing worth doing now, in order: a free paying podium spot in the
 * Theme contest (it pays the most), then in the Battle race, then the
 * nearest player to pass, then a plain nudge to get on the board.
 */
export function yourWeekPlan(
  weekly: WeeklyPlayerBoard | null,
  contest: WeeklyContestBoard | null,
): { move: WeekMove; text: string } {
  const contestOpening = contest ? contestOpportunity(contest) : null;
  if (contestOpening) return { move: 'packs', text: contestOpening };
  const weeklyOpening = weekly ? weeklyOpportunity(weekly) : null;
  if (weeklyOpening) return { move: 'battle', text: weeklyOpening };
  const contestGap = contest ? pointsToPass(contest.players, contest.me) : null;
  if (contestGap !== null) {
    return {
      move: 'packs',
      text: `${formatCount(contestGap, 'point')} to pass the next player in the Theme contest.`,
    };
  }
  const weeklyGap = weekly?.me?.pointsToNextRank ?? null;
  if (weeklyGap !== null) {
    return {
      move: 'battle',
      text: `${formatCount(weeklyGap, 'point')} to pass the next player in the Battle race.`,
    };
  }
  if (weekly?.me?.rank === 1) {
    return { move: 'battle', text: 'You lead the Battle race.' };
  }
  return { move: 'battle', text: 'Win a Wiki Battle to get on the Battle race.' };
}

const MOVES: Record<WeekMove, { href: string; label: string; Icon: typeof Swords }> = {
  battle: { href: '/battle', label: 'Play a Wiki Battle', Icon: Swords },
  packs: { href: '/pack', label: 'Open a pack', Icon: Package },
};

function Standing({
  title,
  me,
  reward,
}: {
  title: string;
  me: { rank: number; score: number; total: number } | null;
  /** What this place pays, when it pays anything. */
  reward: ContestPrize | null;
}) {
  return (
    <div className="min-w-0 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-inset ring-surface-border">
      <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
        {title}
      </p>
      {me ? (
        <>
          <p className="text-sm text-ink-secondary">
            <strong className="text-lg tabular-nums text-ink">#{formatNumber(me.rank)}</strong> of{' '}
            {formatNumber(me.total)}
          </p>
          <p className="text-xs text-ink-muted">{formatCount(me.score, 'point')}</p>
          {reward && reward.coins > 0 ? (
            <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
              Worth <WikicoinIcon /> {formatNumber(reward.coins)}
              <span className="sr-only">WikiCoins</span>
              {reward.proPack ? ' + a PRO pack' : null}
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-ink-muted">Not on the board yet</p>
      )}
    </div>
  );
}

export function YourWeek({
  weekly,
  contest,
}: {
  weekly: WeeklyPlayerBoard | null;
  contest: WeeklyContestBoard | null;
}) {
  const plan = yourWeekPlan(weekly, contest);
  const move = MOVES[plan.move];
  const resetInMs = weekly?.resetInMs ?? contest?.endsInMs ?? null;
  const weeklyMe = weekly?.me ?? null;
  const contestMe = contest?.me ?? null;
  const contestReward = contestMe ? contestPrize(contestMe.rank, contestMe.score) : null;
  return (
    <section
      aria-labelledby="your-week-title"
      className="space-y-3 rounded-xl bg-gradient-to-br from-amber-100 via-[var(--panel-solid)] to-sky-100 p-4 ring-1 ring-inset ring-amber-400/30 dark:from-amber-400/15 dark:via-transparent dark:to-blue-500/10"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="your-week-title" className="text-base font-bold text-ink">
          Your week
        </h2>
        {resetInMs !== null ? (
          <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
            <Clock className="h-3.5 w-3.5" aria-hidden />
            Resets in {formatTimeLeft(resetInMs)}
          </span>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Standing
          title="Battle race"
          me={weeklyMe}
          reward={weeklyMe ? { coins: weeklyMe.projectedCoins, proPack: false } : null}
        />
        <Standing title="Theme contest" me={contestMe} reward={contestReward} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-48 text-sm text-ink-secondary">{plan.text}</p>
        <Link href={move.href} className="btn-primary shrink-0">
          <move.Icon className="h-4 w-4" aria-hidden />
          {move.label}
        </Link>
      </div>
    </section>
  );
}

function BattleRace({
  weekly,
  selfId,
  scope,
  friendIds,
  alreadySaid,
}: {
  weekly: WeeklyPlayerBoard;
  selfId: string | null;
  scope: LeaderboardScope;
  friendIds: ReadonlySet<string>;
  /** What "Your week", right above, already tells the player. */
  alreadySaid: string | null;
}) {
  const everyone = scope === 'everyone';
  const opportunity = everyone ? weeklyOpportunity(weekly) : null;
  const { lastWeek } = weekly;
  const entries: BoardEntry[] = weekly.players.map((player) => ({
    userId: player.userId,
    rank: player.rank,
    medal: earnsMedal(player.rank, player.score, WEEKLY_PLAYER_MIN_POINTS),
    name: player.username,
    avatar: { src: player.avatar, avatarCard: player.avatarCard },
    score: formatNumber(player.score),
  }));
  return (
    <section
      id="battle-race"
      className="panel scroll-mt-24 space-y-3 p-4"
      aria-labelledby="battle-race-title"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
            <Swords className="h-3.5 w-3.5" aria-hidden />
            Battle race
          </p>
          <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
            <Clock className="h-3.5 w-3.5" aria-hidden />
            Ends in {formatTimeLeft(weekly.resetInMs)}
          </span>
        </div>
        <h2 id="battle-race-title" className="text-lg font-bold tracking-tight text-ink">
          Most points this week
        </h2>
        <p className="text-sm text-ink-secondary">
          Win battles, sell at auction and send cards as gifts. What you own does not count, so
          anyone can climb.
        </p>
      </div>

      {lastWeek && everyone ? (
        <p
          role="status"
          className="rounded-lg bg-emerald-400/10 px-3 py-2 text-xs text-emerald-700 ring-1 ring-inset ring-emerald-400/30 dark:text-emerald-300"
        >
          Last week you finished #{formatNumber(lastWeek.rank)} with {formatNumber(lastWeek.score)}{' '}
          points
          {lastWeek.coins > 0 ? ` and earned ${formatNumber(lastWeek.coins)} WikiCoins.` : '.'}
        </p>
      ) : null}

      {opportunity && opportunity !== alreadySaid ? (
        <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-400/30 dark:text-amber-200">
          {opportunity}
        </p>
      ) : null}

      <RankedBoard
        label="Battle race"
        entries={entries}
        selfId={selfId}
        scope={scope}
        friendIds={friendIds}
        free={{
          hint: `Reach ${formatNumber(WEEKLY_PLAYER_MIN_POINTS)} points`,
          href: '/battle',
          label: 'Battle',
        }}
      />

      <BoardRules summary="Paid in WikiCoins every Monday at 00:00 UTC.">
        <p>
          {battlePointsText()}, 1 per WikiCoin earned from auction sales, and{' '}
          {formatNumber(GIFT_POINTS_BY_RARITY.COMMON)} to{' '}
          {formatNumber(GIFT_POINTS_BY_RARITY.LEGENDARY)} per gifted card by rarity.
        </p>
        <p>
          Rewards: {WEEKLY_PLAYER_TOP_REWARDS.map(formatNumber).join(' / ')} WikiCoins for the
          podium, {formatNumber(WEEKLY_PLAYER_TOP_PERCENT_REWARD)} for the rest of the top 10%, and{' '}
          {formatNumber(WEEKLY_PLAYER_PARTICIPATION_REWARD)} for everyone with{' '}
          {formatNumber(WEEKLY_PLAYER_MIN_POINTS)}+ points.
        </p>
      </BoardRules>
    </section>
  );
}

/** Only guilds with enough real players to win the weekly reward are listed (server side). */
export function GuildsBoard({ guilds }: { guilds: LeaderboardGuild[] | null }) {
  // A guild with no points this week is not ranked: a gold medal at 0 says nothing.
  const scored = (guilds ?? []).filter((guild) => guild.score > 0);
  return (
    <section className="panel space-y-3 p-4" aria-labelledby="guilds-title">
      <h2
        id="guilds-title"
        className="inline-flex items-center gap-2 text-sm font-semibold text-ink"
      >
        <Users className="h-4 w-4 text-blue-400" aria-hidden />
        Top guilds this week
      </h2>
      {guilds === null ? (
        <EmptyBoard label="The guild board is unavailable right now. Please try again soon." />
      ) : guilds.length === 0 ? (
        <div className="space-y-3 rounded-lg bg-surface-sunken px-4 py-6 text-center ring-1 ring-surface-border">
          <p className="text-sm font-semibold text-ink">Start or join a guild</p>
          <p className="text-sm text-ink-muted">
            Guilds with {formatNumber(WEEKLY_REWARD_MIN_PLAYERS)} or more players pay WikiCoins
            every week to each member who scored.
          </p>
          <Link href="/guilds" className="btn-primary">
            <Users className="h-4 w-4" aria-hidden />
            Browse guilds
          </Link>
        </div>
      ) : scored.length > 0 ? (
        <ol
          aria-label="Top guilds"
          className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border"
        >
          {scored.map((guild, index) => (
            <RankRow
              key={guild.guildId}
              rank={index + 1}
              medal={earnsMedal(index + 1, guild.score, 1)}
              name={guild.name}
              detail={formatCount(guild.playerCount, 'player')}
              score={formatNumber(guild.score)}
            />
          ))}
        </ol>
      ) : (
        <EmptyBoard label="No guild has scored yet this week." />
      )}
      {guilds !== null && guilds.length > 0 ? (
        <Link href="/guilds" className="btn-ghost w-full">
          <Users className="h-4 w-4" aria-hidden />
          Browse guilds
        </Link>
      ) : null}
      <BoardRules
        summary={`Guilds with ${formatNumber(WEEKLY_REWARD_MIN_PLAYERS)}+ players score what their members do this week. Resets every Monday at 00:00 UTC.`}
      >
        <p>{battlePointsText()}, plus auction income and gifted cards.</p>
        <p>The top three guilds pay every player who scored for them that week.</p>
      </BoardRules>
    </section>
  );
}

export function EmptyBoard({ label }: { label: string }) {
  return (
    <div className="rounded-lg bg-surface-sunken px-4 py-10 text-center ring-1 ring-surface-border">
      <p className="text-sm text-ink-muted">{label}</p>
    </div>
  );
}

export function WeeklyTab({
  data,
  selfId,
  scope,
  friendIds,
}: {
  data: WeeklyLeaderboard;
  selfId: string | null;
  scope: LeaderboardScope;
  friendIds: ReadonlySet<string>;
}) {
  return (
    <div className="space-y-6">
      {selfId ? <YourWeek weekly={data.weekly} contest={data.contest} /> : null}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        {data.weekly ? (
          <BattleRace
            weekly={data.weekly}
            selfId={selfId}
            scope={scope}
            friendIds={friendIds}
            alreadySaid={selfId ? yourWeekPlan(data.weekly, data.contest).text : null}
          />
        ) : (
          <section className="panel space-y-3 p-4" aria-label="Battle race">
            <EmptyBoard label="The Battle race is unavailable right now. Please try again soon." />
          </section>
        )}
        {data.contest ? (
          <ThemeContest
            contest={data.contest}
            selfId={selfId}
            scope={scope}
            friendIds={friendIds}
            alreadySaid={selfId ? yourWeekPlan(data.weekly, data.contest).text : null}
          />
        ) : (
          <section className="panel space-y-3 p-4" aria-label="Theme contest">
            <EmptyBoard label="The Theme contest is unavailable right now. Please try again soon." />
          </section>
        )}
      </div>
      {scope === 'everyone' ? <GuildsBoard guilds={data.guilds} /> : null}
    </div>
  );
}
