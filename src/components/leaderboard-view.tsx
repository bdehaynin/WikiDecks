'use client';

/**
 * components/leaderboard-view.tsx
 * ---------------------------------------------------------------------------
 * Public rankings. Four tabs, each with its own address (`#contest`, `#week`,
 * `#fame`, `#ladder`) so Back, reload and shared links keep the tab:
 *
 * - "Weekly contest": this week's themed contest (`lib/contests.ts`). It
 *   carries the biggest prizes, so the page opens on it unless nobody has
 *   entered yet while the weekly board has players.
 * - "This week": the weekly players board (points for what you did this
 *   week, reset every Monday, with rewards) beside the weekly guild board.
 * - "Hall of Fame": the all-time board (collection power plus a bounty per
 *   battle won, never resets). Players gone for 60 days sit apart as Legends.
 * - "Battle ladder": this month's ranked Wiki Battle ratings.
 *
 * No session gate: rankings are readable signed out, with an invitation to
 * sign up. When signed in, the caller's own row is highlighted and their
 * standing, projected reward and last week's result are shown. Every row
 * comes from `RankRow`, and a medal only marks a podium place that pays
 * (`lib/leaderboard-hints.ts`).
 */

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Award, Clock, Gavel, Loader2, Swords, Trophy, Users } from 'lucide-react';

import {
  errorMessage,
  getLeaderboard,
  type LeaderboardResponse,
  type WeeklyPlayerBoard,
} from '@/lib/api-client';
import {
  BOT_WIN_GUILD_POINTS,
  DUEL_WIN_SCORE_POINTS,
  GIFT_POINTS_BY_RARITY,
  GUILD_WIN_POINTS,
  WEEKLY_REWARD_MIN_PLAYERS,
} from '@/lib/guilds';
import {
  WEEKLY_PLAYER_MIN_POINTS,
  WEEKLY_PLAYER_PARTICIPATION_REWARD,
  WEEKLY_PLAYER_TOP_PERCENT_REWARD,
  WEEKLY_PLAYER_TOP_REWARDS,
} from '@/lib/weekly-board';
import {
  defaultTab,
  earnsMedal,
  HALL_OF_FAME_ACTIVE_DAYS,
  LEADERBOARD_TABS,
  paidPodiumCount,
  PODIUM_SIZE,
  tabFromHash,
  type LeaderboardTab,
} from '@/lib/leaderboard-hints';
import { formatCount, formatNumber } from '@/lib/format';

import { BattleLadderBoard } from './battle-ladder';
import { BoardRules, profileHref, RankRow } from './rank-row';
import { RecentBattlesPanel } from './recent-battles';
import { WeeklyContest } from './weekly-contest';

/** "3d 4h", "5h 20m" or "12m" until the weekly reset. */
export function formatReset(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

/** How battle wins score this week, shared by the player and guild boards. */
function battlePointsText(): string {
  return `${formatNumber(GUILD_WIN_POINTS)} per Wiki Battle won against another player, ${formatNumber(
    BOT_WIN_GUILD_POINTS,
  )} per quick match won`;
}

const PANEL_ID = 'leaderboard-panel';
const tabId = (value: LeaderboardTab) => `leaderboard-tab-${value}`;

export function LeaderboardView() {
  const { data: session, status } = useSession();
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  const [tab, setTab] = useState<LeaderboardTab | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const tabRefs = useRef(new Map<LeaderboardTab, HTMLButtonElement>());

  const selfId = session?.user?.id ?? null;
  const signedOut = status === 'unauthenticated';

  const fallbackTab = useCallback(
    (loaded: LeaderboardResponse | null): LeaderboardTab =>
      defaultTab(
        loaded?.contest ? loaded.contest.players.length : null,
        loaded?.weekly ? loaded.weekly.players.length : null,
      ),
    [],
  );

  // The address names the tab; Back and Forward move between tabs.
  useEffect(() => {
    const fromAddress = () => setTab(tabFromHash(window.location.hash));
    fromAddress();
    window.addEventListener('popstate', fromAddress);
    window.addEventListener('hashchange', fromAddress);
    return () => {
      window.removeEventListener('popstate', fromAddress);
      window.removeEventListener('hashchange', fromAddress);
    };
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

  const shown: LeaderboardTab = tab ?? fallbackTab(board);

  const select = (value: LeaderboardTab, focus = false) => {
    if (value !== shown) window.history.pushState(null, '', `#${value}`);
    setTab(value);
    if (focus) tabRefs.current.get(value)?.focus();
  };

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = LEADERBOARD_TABS.findIndex(([value]) => value === shown);
    const last = LEADERBOARD_TABS.length - 1;
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = last;
    if (next === null) return;
    event.preventDefault();
    const target = LEADERBOARD_TABS.at(next);
    if (target) select(target[0], true);
  };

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
      {signedOut ? <VisitorBanner /> : null}

      <div
        role="tablist"
        aria-label="Leaderboard"
        className="scrollbar-none -mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
      >
        {LEADERBOARD_TABS.map(([value, label]) => {
          const selected = shown === value;
          return (
            <button
              key={value}
              ref={(node) => {
                if (node) tabRefs.current.set(value, node);
                else tabRefs.current.delete(value);
              }}
              id={tabId(value)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={PANEL_ID}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(value)}
              onKeyDown={onTabKey}
              className={selected ? 'btn-primary shrink-0' : 'btn-ghost shrink-0'}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={tabId(shown)}>
        {shown === 'week' ? (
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
        ) : shown === 'contest' ? (
          board.contest ? (
            <WeeklyContest contest={board.contest} selfId={selfId} />
          ) : (
            <section className="panel space-y-3 p-4" aria-label="Weekly contest">
              <EmptyBoard label="The weekly contest is unavailable right now. Please try again soon." />
            </section>
          )
        ) : shown === 'fame' ? (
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
    </div>
  );
}

function VisitorBanner() {
  return (
    <section
      aria-label="Join the rankings"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-gradient-to-br from-amber-400/15 via-transparent to-blue-500/10 p-4 ring-1 ring-inset ring-amber-400/30"
    >
      <p className="text-sm text-ink-secondary">
        <strong className="text-ink">Every player is ranked automatically.</strong> Sign up free to
        compete for weekly WikiCoins and card packs.
      </p>
      <div className="flex flex-wrap gap-2">
        <Link href="/register" className="btn-primary">
          Sign up to compete
        </Link>
        <Link href="/login?callbackUrl=/leaderboard" className="btn-ghost">
          Sign in
        </Link>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// This week: players
// ---------------------------------------------------------------------------

/** "Only 1 player has reached 250 points...": shown while a paying podium place is open. */
export function weeklyOpportunity(weekly: WeeklyPlayerBoard): string | null {
  const paid = paidPodiumCount(weekly.players, WEEKLY_PLAYER_MIN_POINTS);
  if (paid >= PODIUM_SIZE) return null;
  const me = weekly.me;
  if (me && earnsMedal(me.rank, me.score, WEEKLY_PLAYER_MIN_POINTS)) return null;
  const min = formatNumber(WEEKLY_PLAYER_MIN_POINTS);
  const reward = formatNumber(WEEKLY_PLAYER_TOP_REWARDS[paid] ?? 0);
  if (paid === 0) {
    return `Nobody has reached ${min} points yet this week, so the whole podium is open: ${min} points wins ${reward} WikiCoins.`;
  }
  const who = paid === 1 ? 'Only 1 player has' : `Only ${paid} players have`;
  return `${who} reached ${min} points this week, so a podium spot is still open: ${min} points wins at least ${reward} WikiCoins.`;
}

function WeeklyPlayers({ weekly, selfId }: { weekly: WeeklyPlayerBoard; selfId: string | null }) {
  const { me, lastWeek } = weekly;
  const opportunity = weeklyOpportunity(weekly);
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
          No points yet this week. Win a Wiki Battle, sell at auction or gift a card to get on the
          board. {formatNumber(WEEKLY_PLAYER_MIN_POINTS)} points earns a reward.
        </p>
      ) : null}

      {opportunity ? (
        <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-400/30 dark:text-amber-200">
          {opportunity}
        </p>
      ) : null}

      {weekly.players.length > 0 ? (
        <ol className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
          {weekly.players.map((player, index) => (
            <RankRow
              key={player.userId}
              rank={player.rank}
              medal={earnsMedal(player.rank, player.score, WEEKLY_PLAYER_MIN_POINTS)}
              name={player.username}
              href={profileHref(player.userId)}
              avatar={{ src: player.avatar, avatarCard: player.avatarCard }}
              score={formatNumber(player.score)}
              isSelf={selfId !== null && selfId === player.userId}
              gapBefore={index > 0 && player.rank - (weekly.players[index - 1]?.rank ?? 0) > 1}
            />
          ))}
        </ol>
      ) : (
        <EmptyBoard label="Nobody has scored yet this week. Be the first." />
      )}

      <div className="flex flex-wrap gap-2">
        <Link href="/battle" className="btn-primary">
          <Swords className="h-4 w-4" aria-hidden />
          Play a Wiki Battle
        </Link>
        <Link href="/auctions" className="btn-ghost">
          <Gavel className="h-4 w-4" aria-hidden />
          Sell at auction
        </Link>
      </div>

      <BoardRules summary="Points for what you do this week, paid in WikiCoins every Monday. What you own does not count, so anyone can climb.">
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

// ---------------------------------------------------------------------------
// This week: guilds
// ---------------------------------------------------------------------------

function GuildsBoard({ guilds }: { guilds: LeaderboardResponse['guilds'] }) {
  // A guild with no points this week is not ranked: a gold medal at 0 says nothing.
  const scored = guilds.filter((guild) => guild.score > 0);
  return (
    <section className="panel space-y-3 p-4" aria-label="Top guilds">
      <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
        <Users className="h-4 w-4 text-blue-400" aria-hidden />
        Top guilds this week
      </h2>
      {scored.length > 0 ? (
        <ol className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
          {scored.map((guild, index) => (
            <RankRow
              key={guild.guildId}
              rank={index + 1}
              medal={earnsMedal(index + 1, guild.score, 1)}
              name={guild.name}
              detail={formatCount(guild.memberCount, 'member')}
              score={formatNumber(guild.score)}
            />
          ))}
        </ol>
      ) : (
        <EmptyBoard label="No guild has scored yet this week." />
      )}
      <Link href="/guilds" className="btn-ghost w-full">
        <Users className="h-4 w-4" aria-hidden />
        Browse guilds
      </Link>
      <BoardRules summary="Guilds score what their members do this week. Resets every Monday at 00:00 UTC.">
        <p>{battlePointsText()}, plus auction income and gifted cards.</p>
        <p>
          The top three guilds with at least {formatNumber(WEEKLY_REWARD_MIN_PLAYERS)} players pay
          every player who scored for them that week.
        </p>
      </BoardRules>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Hall of Fame
// ---------------------------------------------------------------------------

function FameRow({
  player,
  rank,
  selfId,
}: {
  player: LeaderboardResponse['players'][number];
  rank: number | null;
  selfId: string | null;
}) {
  const achievements = player.achievements.length;
  return (
    <RankRow
      rank={rank}
      medal={rank !== null && earnsMedal(rank, player.score, 1)}
      name={player.username}
      href={profileHref(player.userId)}
      avatar={{ src: player.avatar, avatarCard: player.avatarCard }}
      isSelf={selfId !== null && selfId === player.userId}
      extra={
        achievements > 0 ? (
          <span
            className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-amber-700 dark:text-amber-300"
            title={formatCount(achievements, 'achievement')}
          >
            <Award className="h-3 w-3" aria-hidden />
            {achievements}
          </span>
        ) : null
      }
      detail={
        player.duelsWon > 0
          ? `${formatCount(player.cardCount, 'card')} · ${formatCount(player.duelsWon, 'battle')} won`
          : formatCount(player.cardCount, 'card')
      }
      score={formatNumber(player.score)}
    />
  );
}

function HallOfFame({
  players,
  selfId,
}: {
  players: LeaderboardResponse['players'];
  selfId: string | null;
}) {
  const ranked = players.filter((player) => player.active);
  const legends = players.filter((player) => !player.active);
  return (
    <section className="panel space-y-3 p-4" aria-label="Hall of Fame">
      <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
        <Trophy className="h-4 w-4 text-amber-400" aria-hidden />
        Hall of Fame
      </h2>
      {ranked.length > 0 ? (
        <ol className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
          {ranked.map((player, index) => (
            <FameRow key={player.userId} player={player} rank={index + 1} selfId={selfId} />
          ))}
        </ol>
      ) : (
        <EmptyBoard label="No players ranked yet." />
      )}
      {legends.length > 0 ? (
        <details className="rounded-lg bg-surface-sunken ring-1 ring-surface-border">
          <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium text-ink-secondary">
            Legends ({formatNumber(legends.length)})
          </summary>
          <p className="px-3 pb-2 text-xs text-ink-muted">
            Players who have not visited in {HALL_OF_FAME_ACTIVE_DAYS} days. They rejoin the ranking
            when they come back.
          </p>
          <ul className="divide-y divide-surface-border border-t border-surface-border">
            {legends.map((player) => (
              <FameRow key={player.userId} player={player} rank={null} selfId={selfId} />
            ))}
          </ul>
        </details>
      ) : null}
      <BoardRules summary="Your all-time score. It never resets.">
        <p>
          The power of every card you own (ATK + DEF + a rarity bonus), plus{' '}
          {formatNumber(DUEL_WIN_SCORE_POINTS)} per battle won.
        </p>
      </BoardRules>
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
