import type { Metadata } from 'next';

import { MarketplaceView } from '@/components/marketplace-view';

export const metadata: Metadata = {
  title: 'Auction House',
  description:
    'Bid on fellow players’ card auctions, buy listings out instantly, or auction your own cards to the highest bidder.',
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
        <p className="mt-1 text-sm text-slate-400">
          Bid on fellow players&apos; listings with wikicoins, buy out cards instantly, or auction
          your own cards to the highest bidder.
        </p>
      </header>

      <MarketplaceView />
    </div>
  );
}
