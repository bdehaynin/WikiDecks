import type { Metadata } from 'next';
import Link from 'next/link';

import { CatalogView } from '@/components/catalog-view';

export const metadata: Metadata = {
  title: 'Catalog',
  description: 'Every discoverable WikiDecks card, browsable by rarity and article text.',
};

/**
 * Fully public: the catalogue is the game's shop window, so this page holds
 * no data-fetching logic of its own. The "All collections" link leads to
 * the signed-in-only category browser, since per-card ownership needs a
 * session - the public catalogue below stays usable without one.
 */
export default function CatalogPage() {
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-white">Catalog</h1>
        <Link href="/catalog/sets" className="btn-ghost">
          All collections
        </Link>
      </header>

      <CatalogView />
    </div>
  );
}
