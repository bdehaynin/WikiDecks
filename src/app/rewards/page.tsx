import type { Metadata } from 'next';

import { RewardsWeek } from '@/components/rewards-week';

export const metadata: Metadata = {
  title: 'Rewards',
  description: 'This week’s quests, guild chest and races, with WikiCoin rewards.',
};

export default function RewardsPage() {
  return <RewardsWeek />;
}
