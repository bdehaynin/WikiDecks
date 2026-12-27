import { Suspense } from 'react';
import type { Metadata } from 'next';

import { PanelLoading } from '@/components/page-loading';
import { TradesView } from '@/components/trades-view';

export const metadata: Metadata = {
  title: 'Trades',
  description: 'Trade cards and WikiCoins with your friends.',
};

/**
 * Proposals and swaps are session-dependent and refresh after every action,
 * so - like the collection screen - this page renders a client component
 * inside a static shell rather than fetching on the server.
 */
export default function TradesPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Trades</h1>
      </header>

      {/* The view reads the address (`?tab=history`), which a static page only has in the browser. */}
      <Suspense fallback={<PanelLoading />}>
        <TradesView />
      </Suspense>
    </div>
  );
}
