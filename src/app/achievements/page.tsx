import type { Metadata } from 'next';

import { AchievementsView } from '@/components/achievements-view';

export const metadata: Metadata = {
  title: 'Achievements',
  description: 'Weekly quests and achievements with WikiCoin rewards.',
};

export const dynamic = 'force-dynamic';

/**
 * Progress is evaluated per viewer via `GET /api/achievements` and
 * `GET /api/quests`, so this page is a thin shell around one client view
 * like the other authenticated screens. The view puts every reward ready to
 * claim at the top, then this week's quests, then the long achievements.
 */
export default function AchievementsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Achievements</h1>
      </header>

      <AchievementsView />
    </div>
  );
}
