import type { Metadata } from 'next';

import { CollectionTabs } from '@/components/collection-tabs';
import { TradeUpPanel } from '@/components/trade-up-panel';

export const metadata: Metadata = {
  title: 'Trade up',
  description: 'Trade spare WikiDecks cards for one of the next rarity.',
};

/** Static shell around the client view, like the other Collection screens. */
export default function CollectionTradeUpPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Collection</h1>
        <CollectionTabs />
      </header>

      <TradeUpPanel />
    </div>
  );
}
