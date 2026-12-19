'use client';

/**
 * components/profile-collection-tab.tsx
 * ---------------------------------------------------------------------------
 * A friend's binder on their public profile: paginated card grid with
 * text search and a tag filter drawn from the target player's own tags.
 *
 * Reads the public inventory (`GET /api/users/inventory`, card data only -
 * never coins or email). Cards open read-only in the details modal
 * (`owner={null}`): looking, not touching.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { BookMarked, Loader2, Search } from 'lucide-react';

import {
  errorMessage,
  getPublicInventory,
  toDisplayCardFromInventory,
  type PublicInventoryCard,
} from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { stripTagHashes } from '@/lib/tags';
import { tagColorStyle } from '@/lib/tag-colors';

import { WikiCard } from './wiki-card';
import { CardDetailsModal } from './cards/card-details-modal';
import { EmptyState } from './empty-state';
import { useTagColors } from './tag-color-provider';
import { useDebouncedValue } from '@/lib/use-debounced-value';

const PAGE_LIMIT = 60;

export function ProfileCollectionTab({
  userId,
  isSelf = false,
}: {
  userId: string;
  /** The viewer's own profile: the search box says "your" instead of "their". */
  isSelf?: boolean;
}) {
  const [cards, setCards] = useState<PublicInventoryCard[]>([]);
  const [userTags, setUserTags] = useState<string[]>([]);
  const [userCollections, setUserCollections] = useState<string[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [tag, setTag] = useState<string | null>(null);
  const [collection, setCollection] = useState<string | null>(null);
  const [sort, setSort] = useState<'rarity' | 'name' | 'date-added'>('rarity');
  const [details, setDetails] = useState<DisplayCard | null>(null);
  const { colors: tagColors } = useTagColors();
  const requestId = useRef(0);

  const load = useCallback(
    async (nextOffset: number, append: boolean) => {
      const currentRequest = ++requestId.current;
      setError(null);
      setIsLoading(true);
      try {
        const result = await getPublicInventory(userId, {
          q: debouncedSearch,
          tag,
          category: collection,
          sort,
          limit: PAGE_LIMIT,
          offset: nextOffset,
        });
        if (currentRequest !== requestId.current) return;
        setCards((prev) => (append ? [...prev, ...result.cards] : result.cards));
        setUserTags(result.userTags);
        setUserCollections(result.userCollections ?? []);
        setTotalCount(result.totalCount);
      } catch (cause) {
        if (currentRequest === requestId.current) {
          setError(errorMessage(cause, 'Could not load that collection.'));
        }
      } finally {
        if (currentRequest === requestId.current) setIsLoading(false);
      }
    },
    [userId, debouncedSearch, tag, collection, sort],
  );

  useEffect(() => {
    void load(0, false);
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap gap-2 p-4">
        <div className="relative min-w-0 flex-1 basis-48">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={isSelf ? 'Search your collection…' : 'Search their collection…'}
            aria-label="Search this collection"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <select
          value={sort}
          onChange={(event) => setSort(event.target.value as typeof sort)}
          aria-label="Sort profile collection"
          className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        >
          <option value="rarity">Rarity</option>
          <option value="name">Name</option>
          <option value="date-added">Date added</option>
        </select>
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
        {userCollections.length > 0 ? (
          <select
            value={collection ?? ''}
            onChange={(event) => setCollection(event.target.value || null)}
            aria-label="Filter by collection"
            className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            <option value="">All collections</option>
            {userCollections.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      {isLoading && cards.length === 0 ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">Loading collection</span>
        </div>
      ) : cards.length > 0 ? (
        <>
          <ul
            className={cn(
              'grid grid-cols-1 gap-4 transition-opacity sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
              isLoading && 'opacity-60',
            )}
          >
            {cards.map((row) => (
              <li key={row.userCardId}>
                <WikiCard
                  card={toDisplayCardFromInventory(row)}
                  onSelect={(selected) => setDetails(selected)}
                />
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
          <p className="text-center text-xs text-slate-500">
            Showing {formatNumber(cards.length)} of {formatNumber(totalCount)} collected.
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
          icon={<BookMarked className="h-9 w-9 text-slate-600" aria-hidden />}
          title="Nothing here yet"
          description={
            debouncedSearch || tag || collection
              ? 'No cards match those filters.'
              : 'This collection is empty.'
          }
        />
      )}

      {details ? (
        <CardDetailsModal
          card={details}
          owner={null}
          isPro={false}
          onClose={() => setDetails(null)}
          onChanged={() => {}}
        />
      ) : null}
    </div>
  );
}
