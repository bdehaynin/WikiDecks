import { Suspense } from 'react';
import type { Metadata } from 'next';

import { CollectionTabs } from '@/components/collection-tabs';
import { CollectionWishlistView } from '@/components/collection-wishlist-view';

export const metadata: Metadata = {
  title: 'Wishlist',
  description: 'The WikiDecks cards you want, ready to sort and clear.',
};

/** Static shell around the client view, like the other Collection screens. */
export default function CollectionWishlistPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Collection</h1>
        <CollectionTabs />
      </header>

      <Suspense fallback={<div className="panel h-48" aria-busy="true" />}>
        <CollectionWishlistView />
      </Suspense>
    </div>
  );
}
