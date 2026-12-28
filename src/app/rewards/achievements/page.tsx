import type { Metadata } from 'next';

import { AchievementsView } from '@/components/achievements-view';

export const metadata: Metadata = {
  title: 'Achievements',
  description: 'Long-term goals with WikiCoin rewards.',
};

export default function AchievementsPage() {
  return <AchievementsView />;
}
