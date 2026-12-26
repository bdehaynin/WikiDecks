import type { Metadata } from 'next';

import { FirstVisitGuide } from '@/components/first-visit-guide';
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
export default async function AuctionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const initialSearch = typeof params.q === 'string' ? params.q.trim().slice(0, 512) : '';

  return (
    <div className="space-y-6 [&:has([data-lot-page])>header]:hidden">
      <FirstVisitGuide page="auctions" />
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Auction House</h1>
      </header>

      <MarketplaceView initialSearch={initialSearch} />
    </div>
  );
}
