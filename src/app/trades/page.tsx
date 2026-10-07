import type { Metadata } from 'next';

import { TradesView } from '@/components/trades-view';

export const metadata: Metadata = {
  title: 'Trades',
  description: 'Propose direct card swaps with other players — no auction, no bidding war.',
};

/**
 * Proposals and swaps are session-dependent and refresh after every action,
 * so — like the collection screen — this page renders a client component
 * inside a static shell rather than fetching on the server.
 */
export default function TradesPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Trades</h1>
        <p className="mt-1 text-sm text-slate-400">
          Propose card swaps directly with other players — no auction, no bidding war.
        </p>
      </header>

      <TradesView />
    </div>
  );
}
