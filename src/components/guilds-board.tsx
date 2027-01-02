'use client';

/**
 * components/guilds-board.tsx
 * ---------------------------------------------------------------------------
 * This week's guild board, listing only guilds that can win the weekly reward.
 */

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { Users } from 'lucide-react';

import type { LeaderboardGuild, WeeklyLeaderboard } from '@/lib/api-client';
import { formatCount, formatNumber } from '@/lib/format';
import { BOT_WIN_GUILD_POINTS, GUILD_WIN_POINTS, WEEKLY_REWARD_MIN_PLAYERS } from '@/lib/guilds';
import { earnsMedal } from '@/lib/leaderboard-hints';

import { EarlyLink } from './early-link';
import { BoardRules, RankBadge, RankRow } from './rank-row';

const GuildWindow = dynamic(() => import('./guild-window').then((m) => m.GuildWindow), {
  loading: () => null,
});

/** How battle wins score this week, for the guilds. */
function battlePointsText(): string {
  return `${formatNumber(GUILD_WIN_POINTS)} per Wiki Battle won against another player, ${formatNumber(
    BOT_WIN_GUILD_POINTS,
  )} per quick match won`;
}

/** Only guilds with enough real players to win the weekly reward are listed (server side). */
export function GuildsBoard({
  guilds,
  lastWeek = [],
}: {
  guilds: LeaderboardGuild[] | null;
  lastWeek?: WeeklyLeaderboard['lastWeek'];
}) {
  // A guild with no points this week is not ranked: a gold medal at 0 says nothing.
  const scored = (guilds ?? []).filter((guild) => guild.score > 0);
  const [opened, setOpened] = useState<LeaderboardGuild | null>(null);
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
        <div className="space-y-3 px-4 py-6 text-center">
          <p className="text-sm font-semibold text-ink">Start or join a guild</p>
          <p className="text-sm text-ink-muted">
            Guilds with {formatNumber(WEEKLY_REWARD_MIN_PLAYERS)} or more players pay WikiCoins
            every week to each member who scored.
          </p>
          <EarlyLink href="/guilds" className="btn-primary">
            <Users className="h-4 w-4" aria-hidden />
            Go to Guilds
          </EarlyLink>
        </div>
      ) : scored.length > 0 ? (
        <ol aria-label="Top guilds" className="-mx-2 divide-y divide-surface-border">
          {scored.map((guild, index) => (
            <RankRow
              key={guild.guildId}
              rank={index + 1}
              medal={earnsMedal(index + 1, guild.score, 1)}
              name={guild.name}
              onOpen={() => setOpened(guild)}
              detail={formatCount(guild.playerCount, 'player')}
              score={formatNumber(guild.score)}
            />
          ))}
        </ol>
      ) : (
        <EmptyBoard label="No guild has scored yet this week." />
      )}
      {lastWeek.length > 0 ? (
        <div className="space-y-1 border-t border-surface-border pt-3">
          <h3 className="text-xs font-semibold text-ink-secondary">Last week</h3>
          <ol aria-label="Last week's winners" className="space-y-1">
            {lastWeek.map((winner) => (
              <li key={winner.guildId} className="flex items-center gap-2 text-sm">
                <RankBadge rank={winner.place} medal />
                <span className="min-w-0 flex-1 truncate text-ink">{winner.name}</span>
                <span className="shrink-0 text-xs text-ink-muted">
                  {formatNumber(winner.coins)} WikiCoins each
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {guilds !== null && guilds.length > 0 ? (
        <EarlyLink href="/guilds" className="btn-ghost w-full">
          <Users className="h-4 w-4" aria-hidden />
          Go to Guilds
        </EarlyLink>
      ) : null}
      <BoardRules
        summary={`Guilds with ${formatNumber(WEEKLY_REWARD_MIN_PLAYERS)}+ players score what their members do this week. Resets every Monday at 00:00 UTC.`}
      >
        <p>{battlePointsText()}, plus auction sales and gifted cards.</p>
        <p>The top three guilds pay every player who scored for them that week.</p>
      </BoardRules>
      {opened ? (
        <GuildWindow id={opened.guildId} name={opened.name} onClose={() => setOpened(null)} />
      ) : null}
    </section>
  );
}

function EmptyBoard({ label }: { label: string }) {
  return (
    <div className="px-4 py-6 text-center">
      <p className="text-sm text-ink-muted">{label}</p>
    </div>
  );
}
