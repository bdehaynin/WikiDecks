import { Suspense } from 'react';
import type { Metadata } from 'next';

import { MarketplaceFromAddress } from '@/components/marketplace-view';
import { MarketplaceOutline } from '@/components/marketplace-outline';
import { auctionsPath, FIRST_BOARD_QUERY } from '@/lib/api-client';
import { askEarlyAtPlainAddressScript } from '@/lib/early-session';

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
    <div className="space-y-6 [&:has([data-lot-page])>header]:hidden">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Auction House</h1>
      </header>

      {/* The first lots are on the way while the page's code still loads. */}
      <script
        dangerouslySetInnerHTML={{
          __html: askEarlyAtPlainAddressScript(auctionsPath(FIRST_BOARD_QUERY)),
        }}
      />
      <Suspense fallback={<MarketplaceOutline />}>
        <MarketplaceFromAddress />
      </Suspense>
    </div>
  );
}
