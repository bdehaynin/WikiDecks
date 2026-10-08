import Link from 'next/link';

import { CollectionView } from '@/components/collection-view';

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
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Collection</h1>
          <p className="mt-1 text-sm text-slate-400">
            Every card you own, generated from a real English Wikipedia article.
          </p>
        </div>
        <Link href="/collection/sets" className="btn-ghost">
          Category sets & rewards
        </Link>
      </header>

      <CollectionView />
    </div>
  );
}
