import type { Metadata } from 'next';

import { MarketplaceView } from '@/components/marketplace-view';

export const metadata: Metadata = {
  title: 'Auction House',
  description: 'Buy and sell WikiDecks cards at auction.',
};

/**
 * The auction house is session-dependent (balances, PRO analytics) and
 * refreshes after every bid, so - like the collection screen - it renders a
 * client component inside a static shell rather than fetching on the server.
 */
export default function AuctionsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Auction House</h1>
      </header>

      <MarketplaceView />
    </div>
  );
}
