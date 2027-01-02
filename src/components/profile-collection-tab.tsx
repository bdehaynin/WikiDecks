'use client';

/**
 * components/profile-collection-tab.tsx
 * ---------------------------------------------------------------------------
 * A friend's binder on their public profile: paginated card grid with
 * text search and a tag filter drawn from the target player's own tags.
 *
 * Reads the public inventory (`GET /api/users/inventory`, card data only -
 * never coins or email). Cards open read-only in the details modal
 * (`owner={null}`): looking, not touching. A friend's card can be asked for
 * in a trade from there.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpDown, BookMarked, Loader2, Search } from 'lucide-react';

import {
  errorMessage,
  getPublicInventory,
  toDisplayCardFromInventory,
  type PublicInventoryCard,
} from '@/lib/api-client';
import { cardNeighbours } from '@/lib/card-neighbours';
import type { CategoryChoice, CategoryOption } from '@/lib/category-search';
import type { RarityTier } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { withNextPage } from '@/lib/next-page';
import { stripTagHashes } from '@/lib/tags';
import { tagColorStyle } from '@/lib/tag-colors';

import { CopiesBadge } from './copies-badge';
import { WikiCard } from './wiki-card';
import {
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  useCardGridSize,
} from './card-grid-size';
import { CategoryFilter } from './category-filter';
import { RarityFilterChip, RarityFilters } from './rarity-filters';
import { SelectMenu } from './select-menu';
import { PlayerCardWindow } from './player-card-window';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { useToast } from './toast-provider';
import { useTagColors } from './tag-color-provider';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useSearchSort } from '@/lib/use-search-sort';

const PAGE_LIMIT = 60;

export function ProfileCollectionTab({
  userId,
  tradeWith = null,
}: {
  userId: string;
  /** The player's name when they are a friend: their cards can then be asked for. */
  tradeWith?: string | null;
}) {
  const [cards, setCards] = useState<PublicInventoryCard[]>([]);
  const [userTags, setUserTags] = useState<string[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [tag, setTag] = useState<string | null>(null);
  const [rarity, setRarity] = useState<RarityTier | null>(null);
  const [category, setCategory] = useState<CategoryChoice | null>(null);
  const [missing, setMissing] = useState(false);
  const [wished, setWished] = useState(false);
  const [listSort, setListSort] = useState<'rarity' | 'name' | 'date-added'>('rarity');
  const { sort, setSort, bestOption } = useSearchSort(debouncedSearch, listSort, setListSort);
  const [details, setDetails] = useState<PublicInventoryCard | null>(null);
  const { colors: tagColors } = useTagColors();
  const [gridSize, setGridSize] = useCardGridSize();
  const requestId = useRef(0);
  const { notify } = useToast();

  const load = useCallback(
    async (nextOffset: number, append: boolean) => {
      const currentRequest = ++requestId.current;
      setError(null);
      setIsLoading(true);
      try {
        const result = await getPublicInventory(userId, {
          q: debouncedSearch,
          tag,
          rarity,
          missing,
          wished,
          category: category?.kind === 'exact' ? category.value : null,
          categoryText: category?.kind === 'contains' ? category.value : null,
          sort,
          piles: true,
          limit: PAGE_LIMIT,
          offset: nextOffset,
          facets: nextOffset === 0,
        });
        if (currentRequest !== requestId.current) return;
        setCards((prev) =>
          append ? withNextPage(prev, result.cards, (row) => row.userCardId) : result.cards,
        );
        // Later pages come without the filter menus.
        if (nextOffset === 0) {
          setUserTags(result.userTags);
          setCategories(
            (result.userCollections ?? []).map((name) => ({
              name,
              count: result.userCollectionCounts?.[name] ?? 0,
            })),
          );
        }
        setTotalCount(result.pileTotal ?? result.totalCount);
      } catch (cause) {
        if (currentRequest === requestId.current) {
          const message = errorMessage(cause, 'Could not load that collection.');
          // Under the cards already shown, an error in their place would lose them.
          if (append) notify(message, 'error');
          else setError(message);
        }
      } finally {
        if (currentRequest === requestId.current) setIsLoading(false);
      }
    },
    [userId, debouncedSearch, tag, rarity, missing, wished, category, sort, notify],
  );

  useEffect(() => {
    void load(0, false);
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  return (
    <div className="space-y-4">
      {/* Raised so the category suggestions cover the cards below. */}
      <div className="panel relative z-20 flex flex-wrap gap-2 p-4">
        <div className="relative min-w-0 flex-1 basis-32 sm:basis-48">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search cards…"
            aria-label="Search this collection"
            className="h-full w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <SelectMenu<typeof sort>
          label="Sort profile collection"
          value={sort}
          onChange={setSort}
          icon={ArrowUpDown}
          className="shrink-0"
          options={[
            ...bestOption,
            { value: 'rarity', label: 'Rarity' },
            { value: 'name', label: 'Name' },
            { value: 'date-added', label: 'Date added' },
          ]}
        />
        <CardGridSizeControl size={gridSize} onChange={setGridSize} />
        <div className="flex w-full flex-wrap items-center gap-2">
          <RarityFilters
            shortOnPhones
            selected={new Set(rarity ? [rarity] : [])}
            onToggle={(tier) => setRarity(rarity === tier ? null : tier)}
            onClear={() => setRarity(null)}
          />
          {tradeWith ? (
            <>
              <RarityFilterChip
                active={wished}
                label="On your wishlist"
                onClick={() => setWished((current) => !current)}
              />
              <RarityFilterChip
                active={missing}
                label="Cards you don't have"
                onClick={() => setMissing((current) => !current)}
              />
            </>
          ) : null}

          {categories.length > 0 ? (
            <CategoryFilter
              options={categories}
              value={category}
              onChange={setCategory}
              className="relative w-full sm:w-72"
            />
          ) : null}
        </div>
        {userTags.length > 0 ? (
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter by tag"
          >
            <button
              type="button"
              onClick={() => setTag(null)}
              aria-pressed={tag === null}
              className={cn(
                'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                tag === null
                  ? 'bg-white/10 text-ink ring-slate-400'
                  : 'bg-surface-raised/60 text-ink-muted ring-surface-border hover:text-ink-body',
              )}
            >
              All tags
            </button>
            {userTags.map((entry) => {
              const active = tag === entry;
              return (
                <button
                  key={entry}
                  type="button"
                  onClick={() => setTag(entry)}
                  aria-pressed={active}
                  style={active ? undefined : tagColorStyle(entry, tagColors)}
                  className={cn(
                    'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                    active
                      ? 'bg-white/10 text-ink ring-slate-400'
                      : 'bg-surface-raised/60 ring-surface-border',
                  )}
                >
                  {stripTagHashes(entry)}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {error ? (
        <LoadError message={error} onRetry={() => load(0, false)} />
      ) : isLoading && cards.length === 0 ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
          <span className="sr-only">Loading collection</span>
        </div>
      ) : cards.length > 0 ? (
        <>
          <ul
            className={cn(
              cardGridClassName(gridSize, 'transition-opacity'),
              isLoading && 'opacity-60',
            )}
          >
            {cards.map((row) => (
              <li key={row.userCardId}>
                <div className="relative">
                  <WikiCard
                    card={toDisplayCardFromInventory(row)}
                    size={cardContentSize(gridSize)}
                    gridDensity={gridSize}
                    onSelect={() => setDetails(row)}
                  />
                  <CopiesBadge copies={row.pileCount ?? 1} />
                </div>
                {row.tags.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 px-0.5">
                    {row.tags.map((entry) => (
                      <span
                        key={entry}
                        style={tagColorStyle(entry, tagColors)}
                        className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] text-ink-secondary ring-1 ring-inset ring-surface-border"
                      >
                        {stripTagHashes(entry)}
                      </span>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="text-center text-xs text-ink-muted">
            Showing {formatNumber(cards.length)} of {formatNumber(totalCount)}.
          </p>
          {cards.length < totalCount ? (
            <div className="text-center">
              <button
                type="button"
                onClick={() => void load(cards.length, true)}
                disabled={isLoading}
                className="btn-ghost"
              >
                {isLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Show more ({formatNumber(totalCount - cards.length)} remaining)
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <EmptyState
          icon={<BookMarked className="h-9 w-9 text-ink-muted" aria-hidden />}
          title="Nothing here yet"
          description={
            debouncedSearch || tag || rarity || category || missing || wished
              ? 'No cards match those filters.'
              : 'This collection is empty.'
          }
        />
      )}

      {details ? (
        <PlayerCardWindow
          card={details}
          userId={userId}
          tradeWith={tradeWith}
          onClose={() => setDetails(null)}
          onTraded={() => void load(0, false)}
          neighbours={cardNeighbours(
            cards,
            (card) => card.userCardId === details.userCardId,
            setDetails,
          )}
        />
      ) : null}
    </div>
  );
}
