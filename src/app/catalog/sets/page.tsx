import type { Metadata } from 'next';
import Link from 'next/link';

import { CollectionSetsView } from '@/components/collection-sets-view';

export const metadata: Metadata = {
  title: 'All Collections',
  description: 'Browse every category collection in WikiDecks, started or not.',
};

/**
 * Every category in the game, not just the ones the signed-in player has
 * started (that's `/collection/sets`) - a browsable index of what exists
 * to collect. Still needs a session to show per-card ownership, so it
 * carries the same sign-in gate as the Collection page's version.
 */
export default function CatalogSetsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">All Collections</h1>
        <p className="mt-1 text-sm text-slate-400">
          Every category collection in the game, started or not.{' '}
          <Link href="/catalog" className="text-blue-400 hover:text-blue-300">
            Back to catalog
          </Link>
        </p>
      </header>

      <CollectionSetsView scope="all" />
    </div>
  );
}
