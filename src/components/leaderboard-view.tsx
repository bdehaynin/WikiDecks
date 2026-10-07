'use client';

/**
 * components/leaderboard-view.tsx
 * ---------------------------------------------------------------------------
 * Public rankings: top players and top guilds by score.
 *
 * No session gate — rankings are readable signed out. When signed in, the
 * caller's own row is highlighted so they can find themselves on the board.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Award, Loader2, Medal, Swords, Trophy, Users } from 'lucide-react';

import {
  errorMessage,
  getLeaderboard,
  type LeaderboardGuild,
  type LeaderboardPlayer,
} from '@/lib/api-client';
import { DUEL_WIN_SCORE_POINTS } from '@/lib/guilds';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

function rankMedal(rank: number): string | null {
  if (rank === 1) return 'text-amber-300';
  if (rank === 2) return 'text-slate-300';
  if (rank === 3) return 'text-amber-600';
  return null;
}

export function LeaderboardView() {
  const { data: session } = useSession();
  const [players, setPlayers] = useState<LeaderboardPlayer[]>([]);
  const [guilds, setGuilds] = useState<LeaderboardGuild[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const selfId = session?.user?.id ?? null;

  useEffect(() => {
    let cancelled = false;
    void getLeaderboard()
      .then((board) => {
        if (!cancelled) {
          setPlayers(board.players);
          setGuilds(board.guilds);
        }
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

  if (error) {
    return (
      <p
        role="alert"
        className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
      >
        {error}
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      {/* -------------------------------------------------------- Players */}
      <section className="panel space-y-3 p-4" aria-label="Top players">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Trophy className="h-4 w-4 text-amber-400" aria-hidden />
          Top players
        </h2>
        {players.length > 0 ? (
          <ol className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
            {players.map((player, index) => {
              const rank = index + 1;
              const medal = rankMedal(rank);
              const isSelf = selfId !== null && selfId === player.userId;
              return (
                <li
                  key={player.userId}
                  className={cn(
                    'flex items-center gap-3 px-3 py-2',
                    isSelf && 'rounded-lg bg-blue-500/10 ring-1 ring-inset ring-blue-500/40',
                  )}
                >
                  <span
                    className={cn(
                      'flex w-7 shrink-0 items-center justify-center font-mono text-sm font-bold tabular-nums',
                      medal ?? 'text-slate-500',
                    )}
                    aria-label={`Rank ${rank}`}
                  >
                    {medal ? <Medal className="h-4 w-4" aria-hidden /> : rank}
                  </span>
                  {player.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element -- user-supplied remote URL
                    <img
                      src={player.avatar}
                      alt=""
                      width={32}
                      height={32}
                      className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-surface-border"
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600/30 text-xs font-semibold uppercase text-blue-200 ring-1 ring-blue-500/40"
                    >
                      {player.username.charAt(0)}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 truncate text-sm text-slate-200">
                      {player.username}
                      {isSelf ? (
                        <span className="rounded-full bg-blue-500/20 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-blue-300">
                          You
                        </span>
                      ) : null}
                      {player.achievements.length > 0 ? (
                        <span
                          className="inline-flex items-center gap-0.5 text-[11px] text-amber-300"
                          title={`${player.achievements.length} achievement${player.achievements.length === 1 ? '' : 's'}`}
                        >
                          <Award className="h-3 w-3" aria-hidden />
                          {player.achievements.length}
                        </span>
                      ) : null}
                    </p>
                    <p className="text-[11px] tabular-nums text-slate-500">
                      {formatNumber(player.cardCount)} cards · {formatNumber(player.duelsWon)} duels
                      won
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-amber-300">
                    {formatNumber(player.score)}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <EmptyBoard label="No players ranked yet — open a pack to join the board." />
        )}
      </section>

      {/* --------------------------------------------------------- Guilds */}
      <section className="panel space-y-3 p-4" aria-label="Top guilds">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Users className="h-4 w-4 text-blue-400" aria-hidden />
          Top guilds
        </h2>
        {guilds.length > 0 ? (
          <ol className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
            {guilds.map((guild, index) => {
              const rank = index + 1;
              const medal = rankMedal(rank);
              return (
                <li key={guild.guildId} className="flex items-center gap-3 px-3 py-2">
                  <span
                    className={cn(
                      'flex w-7 shrink-0 items-center justify-center font-mono text-sm font-bold tabular-nums',
                      medal ?? 'text-slate-500',
                    )}
                    aria-label={`Rank ${rank}`}
                  >
                    {medal ? <Medal className="h-4 w-4" aria-hidden /> : rank}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-slate-200">{guild.name}</p>
                    <p className="text-[11px] tabular-nums text-slate-500">
                      {formatNumber(guild.memberCount)} members · {formatNumber(guild.cardCount)}{' '}
                      cards
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-amber-300">
                    {formatNumber(guild.score)}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="space-y-2">
            <EmptyBoard label="No guilds yet — found the first one." />
            <Link href="/guilds" className="btn-primary w-full">
              <Users className="h-4 w-4" aria-hidden />
              Browse guilds
            </Link>
          </div>
        )}
        <p className="inline-flex items-start gap-1.5 text-xs text-slate-500">
          <Swords className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Score = collection power plus {formatNumber(DUEL_WIN_SCORE_POINTS)} per duel won, summed
          across members.
        </p>
      </section>
    </div>
  );
}

function EmptyBoard({ label }: { label: string }) {
  return (
    <div className="rounded-lg bg-surface-sunken px-4 py-10 text-center ring-1 ring-surface-border">
      <p className="text-sm text-slate-400">{label}</p>
    </div>
  );
}
