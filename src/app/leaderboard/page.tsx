import type { Metadata } from 'next';

import { LeaderboardView } from '@/components/leaderboard-view';

export const metadata: Metadata = {
  title: 'Leaderboard',
  description: 'Top players and top guilds by collection power and battle victories.',
};

/**
 * Rankings are public - the shop window for signed-out visitors - so this
 * page fetches the board in the browser without requiring a session.
 */
export default function LeaderboardPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Leaderboard</h1>
      </header>

      <LeaderboardView />
    </div>
  );
}
