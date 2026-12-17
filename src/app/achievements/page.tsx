import type { Metadata } from 'next';
import { getServerSession } from 'next-auth';

import { AchievementsView } from '@/components/achievements-view';
import { WeeklyQuestsPanel } from '@/components/weekly-quests-panel';
import { authOptions } from '@/lib/auth';

export const metadata: Metadata = {
  title: 'Achievements',
  description: 'Weekly quests and achievements with WikiCoin rewards.',
};

export const dynamic = 'force-dynamic';

/**
 * Progress is evaluated per viewer via `GET /api/achievements` and
 * `GET /api/quests`, so this page is a thin shell around client components
 * like the other authenticated screens. Weekly quests come first: they are
 * the small, renewing goals; achievements are the long ones.
 */
export default async function AchievementsPage() {
  const session = await getServerSession(authOptions);
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Quests and achievements</h1>
      </header>

      {session?.user ? <WeeklyQuestsPanel /> : null}

      <AchievementsView />
    </div>
  );
}
