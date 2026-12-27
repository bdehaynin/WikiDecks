import { CollectionTabs } from '@/components/collection-tabs';
import { CollectionView } from '@/components/collection-view';
import { collectionPath, FIRST_COLLECTION_QUERY } from '@/lib/api-client';
import { askEarlyScript } from '@/lib/early-session';

export const metadata = {
  title: 'Collection',
  description: 'Every card you own, generated from a real English Wikipedia article.',
};

/**
 * The inventory is read from `GET /api/collection` in the browser, so this page
 * holds no data-fetching logic of its own. It stays a server component purely
 * to own the route and its metadata.
 *
 * `dynamic` is not forced here: the page has nothing session-dependent to
 * render on the server, so it can be statically prerendered as a shell.
 */
export default function CollectionPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Collection</h1>
        <CollectionTabs />
      </header>

      {/* The first cards are on their way while the page's code still loads. */}
      <script
        dangerouslySetInnerHTML={{ __html: askEarlyScript(collectionPath(FIRST_COLLECTION_QUERY)) }}
      />
      <CollectionView />
    </div>
  );
}
