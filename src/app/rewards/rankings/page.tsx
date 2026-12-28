import type { Metadata } from 'next';

import { RankingsView } from '@/components/rankings-view';

export const metadata: Metadata = {
  title: 'Rankings',
  description: 'Top players and top guilds by collection power and battle victories.',
};

export default function RankingsPage() {
  return <RankingsView />;
}
