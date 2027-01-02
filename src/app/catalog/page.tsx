import type { Metadata } from 'next';

import { CatalogView } from '@/components/catalog-view';
import { EarlyLink } from '@/components/early-link';
import { IndexedCatalogView } from '@/components/indexed-catalog-view';
import { SurpriseCard } from '@/components/surprise-card';
import { catalogIndexPath, catalogIndexSort, parseCatalogUrlState } from '@/lib/catalog-url-state';
import { isCatalogueBrowseReady } from '@/lib/server/catalogue-browse';
import { getActiveSourceIndex } from '@/lib/server/catalogue-source-index';
import { askEarlyScript } from '@/lib/early-session';
import { withDeadline } from '@/lib/with-deadline';

export const metadata: Metadata = {
  title: 'Catalog',
  description: 'Look up any Wikipedia article and see its card: rarity, attack and defense.',
  alternates: { canonical: '/catalog' },
};

/**
 * Known before the page is sent: a view that found out by itself loaded the small catalogue first,
 * then swapped it for the full one under the reader, and what they were typing lost its field.
 */
async function hasFullCatalogue(): Promise<boolean> {
  const index = await getActiveSourceIndex();
  return index ? isCatalogueBrowseReady(index.id) : false;
}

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
  // Without an answer in time the small catalogue opens, and still looks for the full one.
  const full = await withDeadline(
    hasFullCatalogue().catch(() => false),
    1_500,
    false,
  );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Catalog</h1>
        <div className="flex items-center gap-2">
          <SurpriseCard />
          <EarlyLink href="/catalog/sets" className="btn-ghost">
            Sets
          </EarlyLink>
        </div>
      </header>

      {full ? (
        <>
          {/* The first cards are on their way while the page's code still loads. */}
          {initialState.wishlist ? null : (
            <script
              dangerouslySetInnerHTML={{
                __html: askEarlyScript(
                  catalogIndexPath({
                    ...initialState,
                    sort: catalogIndexSort(initialState.sort, initialState.q),
                  }),
                ),
              }}
            />
          )}
          <IndexedCatalogView initialState={initialState} />
        </>
      ) : (
        <CatalogView initialState={initialState} />
      )}
    </div>
  );
}
