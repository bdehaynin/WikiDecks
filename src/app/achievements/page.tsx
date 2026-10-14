import type { Metadata } from 'next';

import { AchievementsView } from '@/components/achievements-view';

export const metadata: Metadata = {
  title: 'Achievements',
  description:
    'Earn WikiCoins across collecting, trading, battles, auctions and wealth - 51 achievements with progress bars and one-tap claims.',
};

/**
 * Progress is evaluated per viewer via `GET /api/achievements`, so this page
 * is a static shell around a client component like the other authenticated
 * screens.
 */
export default function AchievementsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Achievements</h1>
      </header>

      <AchievementsView />
    </div>
  );
}
