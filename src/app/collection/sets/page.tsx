import type { Metadata } from 'next';
import Link from 'next/link';

import { CollectionSetsView } from '@/components/collection-sets-view';
import { CollectionTabs } from '@/components/collection-tabs';

export const metadata: Metadata = {
  title: 'Collection Sets',
  description: 'Complete category sets on WikiDecks for coin rewards.',
};

/**
 * Static shell around the client view, like the other authenticated
 * screens. The Collection tabs keep the other views one tap away.
 *
 * Shows only sets the player has started (`scope="started"`) - the
 * Catalog's own sets page (`/catalog/sets`) lists every category in the
 * game instead.
 */
export default function CollectionSetsPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Collection</h1>
        <CollectionTabs />
        <p className="text-sm text-ink-muted">
          Collect every card in a set to claim its WikiCoin reward.{' '}
          <Link href="/catalog/sets" className="text-blue-400 hover:text-blue-300">
            Browse every collection
          </Link>
        </p>
      </header>

      <CollectionSetsView scope="started" />
    </div>
  );
}
