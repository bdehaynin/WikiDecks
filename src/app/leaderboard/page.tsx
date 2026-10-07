import { LeaderboardView } from '@/components/leaderboard-view';

export const metadata = { title: 'Leaderboard' };

/**
 * Public rankings — no session needed. One round trip feeds all four boards,
 * so this page is a static shell around a single fetch.
 */
export default function LeaderboardPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Leaderboard</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">
          Top collectors, duelists and guilds across the game.
        </p>
      </header>

      <LeaderboardView />
    </div>
  );
}
