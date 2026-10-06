import Link from 'next/link';
import { Search, Star } from 'lucide-react';

import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';
import { RARITY_CHIP, RARITY_TEXT } from '@/lib/rarity-styles';
import { cn } from '@/lib/cn';
import { getCollectionCards } from '@/lib/server/cards';

import { WikiCard } from '@/components/wiki-card';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Collection' };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function CollectionPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;

  const first = (value: string | string[] | undefined): string =>
    (Array.isArray(value) ? value[0] : value) ?? '';

  const search = first(params['q']).trim();
  const rarityParam = first(params['rarity']);
  const rarity: RarityTier | null = isRarityTier(rarityParam) ? rarityParam : null;
  const favoritesOnly = first(params['favorites']) === '1';

  const result = await getCollectionCards({ search, rarity, favoritesOnly });

  const hasFilters = Boolean(search || rarity || favoritesOnly);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Collection</h1>
        <p className="mt-1 text-sm text-slate-400">
          {result.totalCount > 0
            ? `${formatNumber(result.totalCount)} card${result.totalCount === 1 ? '' : 's'} tracked.`
            : 'Your collection is empty.'}
        </p>
      </header>

      {/* ------------------------------------------------------------ Filters */}
      {/*
        A plain GET form rather than a client-side filter widget: the filtered
        result is server-rendered, shareable by URL, and works without
        JavaScript. Each control submits the same query the back button
        restores.
      */}
      <form method="get" className="panel flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-[14rem] flex-1">
          <label
            htmlFor="q"
            className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
          >
            Search
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              aria-hidden
            />
            <input
              id="q"
              type="search"
              name="q"
              defaultValue={search}
              placeholder="Article title…"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="rarity"
            className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
          >
            Rarity
          </label>
          <select
            id="rarity"
            name="rarity"
            defaultValue={rarity ?? ''}
            className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            <option value="">All rarities</option>
            {RARITY_TIERS.map((tier) => (
              <option key={tier} value={tier}>
                {RARITY_LABELS[tier]}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-2 pb-2 text-sm text-slate-300">
          <input
            type="checkbox"
            name="favorites"
            value="1"
            defaultChecked={favoritesOnly}
            className="h-4 w-4 rounded border-surface-border bg-surface-sunken text-blue-500"
          />
          <Star className="h-3.5 w-3.5 text-amber-400" aria-hidden />
          Favourites only
        </label>

        <div className="flex gap-2 pb-0.5">
          <button type="submit" className="btn-primary">
            Apply
          </button>
          {hasFilters ? (
            <Link href="/collection" className="btn-ghost">
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      {/* ------------------------------------------------- Rarity quick links */}
      <nav aria-label="Filter by rarity" className="flex flex-wrap gap-2">
        <FilterChip
          href="/collection"
          active={!rarity && !favoritesOnly}
          label="All"
          count={result.totalCount}
        />
        {RARITY_TIERS.map((tier) => (
          <FilterChip
            key={tier}
            href={`/collection?rarity=${tier}`}
            active={rarity === tier}
            label={RARITY_LABELS[tier]}
            chipClass={RARITY_CHIP[tier]}
            textClass={RARITY_TEXT[tier]}
          />
        ))}
      </nav>

      {result.notice ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          {result.notice}
        </p>
      ) : null}

      {/* ------------------------------------------------------------- Grid */}
      {result.cards.length > 0 ? (
        <>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {result.cards.map((card) => (
              <li key={card.id}>
                <WikiCard card={card} />
              </li>
            ))}
          </ul>

          {hasFilters ? (
            <p className="text-center text-xs text-slate-500">
              Showing {result.cards.length} matching card{result.cards.length === 1 ? '' : 's'}.
            </p>
          ) : null}
        </>
      ) : (
        <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
          <h2 className="text-lg font-semibold text-white">
            {hasFilters ? 'Nothing matches those filters' : 'No cards yet'}
          </h2>
          <p className="max-w-md text-sm text-slate-400">
            {hasFilters
              ? 'Try a different search term or widen the rarity filter.'
              : 'Generate the catalogue from Wikipedia with `npm run db:seed`, then open a booster pack to start collecting.'}
          </p>
          <div className="mt-2 flex gap-2">
            {hasFilters ? (
              <Link href="/collection" className="btn-ghost">
                Clear filters
              </Link>
            ) : null}
            <Link href="/pack" className="btn-primary">
              Open a pack
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

/** Narrow an arbitrary query-string value to a known tier. */
function isRarityTier(value: string): value is RarityTier {
  return (RARITY_TIERS as readonly string[]).includes(value);
}

function FilterChip({
  href,
  active,
  label,
  chipClass,
  textClass,
  count,
}: {
  href: string;
  active: boolean;
  label: string;
  chipClass?: string;
  textClass?: string;
  count?: number;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
        active
          ? 'bg-white/10 text-white ring-slate-400'
          : 'bg-surface-raised/60 text-slate-400 ring-surface-border hover:text-slate-200',
        active && !chipClass ? textClass : undefined,
      )}
    >
      {label}
      {count !== undefined ? (
        <span className="font-mono tabular-nums text-slate-500">{count}</span>
      ) : null}
    </Link>
  );
}
