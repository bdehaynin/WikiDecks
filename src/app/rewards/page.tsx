import type { Metadata } from 'next';

import { RewardsView } from '@/components/rewards-view';

export const metadata: Metadata = {
  title: 'Rewards',
  description: 'Weekly quests and achievements, with WikiCoin rewards.',
};

export default function RewardsPage() {
  return <RewardsView />;
}
