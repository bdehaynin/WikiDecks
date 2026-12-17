import type { Metadata } from 'next';

import { SeasonRecapStory } from '@/components/season-recap-story';

export const metadata: Metadata = {
  title: 'Your season',
  description: 'Your year on WikiDecks: cards, battles, trades and your best pull.',
};

export default function RecapPage() {
  return (
    <div className="py-2 sm:py-6">
      <h1 className="sr-only">Your season on WikiDecks</h1>
      <SeasonRecapStory />
    </div>
  );
}
