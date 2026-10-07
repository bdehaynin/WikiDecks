import type { Metadata } from 'next';

import { CatalogView } from '@/components/catalog-view';

export const metadata: Metadata = {
  title: 'Catalog',
  description: 'Every discoverable WikiDex card, browsable by rarity and article text.',
};

/**
 * Fully public: the catalogue is the game's shop window, so this page holds
 * no data-fetching logic of its own.
 */
export default function CatalogPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Catalog</h1>
        <p className="mt-1 text-sm text-slate-400">
          The global encyclopedia — every card WikiDex knows how to mint.
        </p>
      </header>

      <CatalogView />
    </div>
  );
}
