import type { Metadata } from 'next';
import Link from 'next/link';

import { CatalogView } from '@/components/catalog-view';
import { parseCatalogUrlState } from '@/lib/catalog-url-state';

export const metadata: Metadata = {
  title: 'Catalog',
  description: 'Every discoverable WikiDecks card, browsable by rarity and article text.',
  alternates: { canonical: '/catalog' },
};

/**
 * Fully public: the catalogue is the game's shop window, so this page holds
 * no data-fetching logic of its own. The "Sets" link leads to
 * the category browser, which is public too; progress there needs a session.
 */
export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const initialState = parseCatalogUrlState(await searchParams);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Catalog</h1>
        <Link href="/catalog/sets" className="btn-ghost">
          Sets
        </Link>
      </header>

      <CatalogView initialState={initialState} />
    </div>
  );
}
