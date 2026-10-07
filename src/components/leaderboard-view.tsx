'use client';

/**
 * components/leaderboard-view.tsx
 * ---------------------------------------------------------------------------
 * Public rankings: three player boards plus top guilds, one round trip.
 *
 * Fully public — no session needed. Rank medals for the podium, tabular
 * numerals throughout so columns align. Empty boards render an honest empty
 * state rather than a broken table.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Crown, Loader2, Medal, Swords, Layers, Sparkles, Users } from 'lucide-react';

import { errorMessage, getLeaderboard, type BoardEntry } from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

function rankMedal(rank: number) {
  if (rank === 1) return <Medal className="h-4 w-4 text-amber-400" aria-hidden />;
  if (rank === 2) return <Medal className="h-4 w-4 text-slate-300" aria-hidden />;
  if (rank === 3) return <Medal className="h-4 w-4 text-amber-700" aria-hidden />;
  return (
    <span className="inline-flex w-4 justify-center font-mono text-xs tabular-nums text-slate-500">
      {rank}
    </span>
  );
}

function Board({
  title,
  icon,
  entries,
  scoreLabel,
  renderScore,
}: {
  title: string;
  icon: React.ReactNode;
  entries: BoardEntry[];
  scoreLabel: string;
  renderScore: (entry: BoardEntry) => React.ReactNode;
}) {
  return (
    <section aria-label={title} className="panel overflow-hidden">
      <h2 className="flex items-center gap-2 border-b border-surface-border px-5 py-4 text-base font-semibold text-white">
        {icon}
        {title}
      </h2>
      {entries.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-slate-500">No entries yet.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-surface-border text-left text-[11px] uppercase tracking-wider text-slate-500">
              <th scope="col" className="w-12 py-2 pl-5 pr-2 font-medium">
                <span className="sr-only">Rank</span>
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                Player
              </th>
              <th scope="col" className="py-2 pr-5 text-right font-medium">
                {scoreLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id} className="border-b border-surface-border/40 last:border-0">
                <td className="py-2 pl-5 pr-2">{rankMedal(entry.rank)}</td>
                <td className="max-w-[10rem] truncate py-2 pr-4 text-slate-200">
                  {entry.username ?? entry.name ?? 'Unknown'}
                </td>
                <td className="py-2 pr-5 text-right font-mono tabular-nums text-white">
                  {renderScore(entry)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function LeaderboardView() {
  const [data, setData] = useState<{
    players: { byPower: BoardEntry[]; byDuelsWon: BoardEntry[]; byCards: BoardEntry[] };
    guilds: BoardEntry[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getLeaderboard()
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorMessage(cause, 'Could not load the leaderboard.'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

  if (!data) {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Loading leaderboard</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className={cn('grid gap-4', 'md:grid-cols-2', 'xl:grid-cols-3')}>
        <Board
          title="Top collectors"
          icon={<Sparkles className="h-4 w-4 text-violet-400" aria-hidden />}
          entries={data.players.byPower}
          scoreLabel="Power"
          renderScore={(entry) => formatNumber(Number(entry.score))}
        />
        <Board
          title="Top duelists"
          icon={<Swords className="h-4 w-4 text-red-400" aria-hidden />}
          entries={data.players.byDuelsWon}
          scoreLabel="Wins"
          renderScore={(entry) => formatNumber(Number(entry.score))}
        />
        <Board
          title="Biggest collections"
          icon={<Layers className="h-4 w-4 text-blue-400" aria-hidden />}
          entries={data.players.byCards}
          scoreLabel="Cards"
          renderScore={(entry) => formatNumber(Number(entry.score))}
        />
      </div>

      <section aria-label="Top guilds" className="panel overflow-hidden">
        <h2 className="flex items-center gap-2 border-b border-surface-border px-5 py-4 text-base font-semibold text-white">
          <Users className="h-4 w-4 text-green-400" aria-hidden />
          Top guilds
        </h2>
        {data.guilds.length === 0 ? (
          <div className="px-5 py-6 text-center text-sm text-slate-500">
            No guilds yet.{' '}
            <Link href="/guilds" className="text-blue-400 underline underline-offset-2">
              Found the first one
            </Link>
            .
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-border text-left text-[11px] uppercase tracking-wider text-slate-500">
                <th scope="col" className="w-12 py-2 pl-5 pr-2 font-medium">
                  <span className="sr-only">Rank</span>
                </th>
                <th scope="col" className="py-2 pr-4 font-medium">
                  Guild
                </th>
                <th scope="col" className="hidden py-2 pr-4 font-medium sm:table-cell">
                  Members
                </th>
                <th scope="col" className="py-2 pr-5 text-right font-medium">
                  Power
                </th>
              </tr>
            </thead>
            <tbody>
              {data.guilds.map((entry) => (
                <tr key={entry.id} className="border-b border-surface-border/40 last:border-0">
                  <td className="py-2 pl-5 pr-2">{rankMedal(entry.rank)}</td>
                  <td className="max-w-[10rem] truncate py-2 pr-4 text-slate-200">
                    <span className="inline-flex items-center gap-1.5">
                      {entry.rank === 1 ? (
                        <Crown className="h-3.5 w-3.5 text-amber-400" aria-hidden />
                      ) : null}
                      {entry.name}
                    </span>
                  </td>
                  <td className="hidden py-2 pr-4 font-mono tabular-nums text-slate-400 sm:table-cell">
                    {typeof entry.memberCount === 'number' ? entry.memberCount : '—'}
                  </td>
                  <td className="py-2 pr-5 text-right font-mono tabular-nums text-white">
                    {formatNumber(Number(entry.score))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
