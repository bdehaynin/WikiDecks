import type { Metadata } from 'next';
import Link from 'next/link';

import { CollectionSetsView } from '@/components/collection-sets-view';

export const metadata: Metadata = {
  title: 'Collection Sets',
  description: 'Complete category sets on WikiDecks for coin rewards.',
};

/**
 * Static shell around the client view, like the other authenticated
 * screens. A backlink keeps the hub one tap away.
 *
 * Shows only sets the player has started (`scope="started"`) - the
 * Catalog's own sets page (`/catalog/sets`) lists every category in the
 * game instead.
 */
export default function CollectionSetsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Collection Sets</h1>
        <p className="mt-1 text-sm text-slate-400">
          Collect every card in a set to claim its WikiCoin reward.{' '}
          <Link href="/collection" className="text-blue-400 hover:text-blue-300">
            Back to collection
          </Link>{' '}
          ·{' '}
          <Link href="/catalog/sets" className="text-blue-400 hover:text-blue-300">
            Browse every collection
          </Link>
        </p>
      </header>

      <CollectionSetsView scope="started" />
    </div>
  );
}
