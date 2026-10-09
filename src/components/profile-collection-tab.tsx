'use client';

/**
 * components/profile-collection-tab.tsx
 * ---------------------------------------------------------------------------
 * A friend's binder on their public profile: paginated card grid with
 * text search and a tag filter drawn from the target player's own tags.
 *
 * Reads the public inventory (`GET /api/users/inventory`, card data only —
 * never coins or email). Cards open read-only in the details modal
 * (`owner={null}`): looking, not touching.
 */

import { useCallback, useEffect, useState } from 'react';
import { BookMarked, Loader2, Search } from 'lucide-react';

import { errorMessage, getPublicInventory, type PublicInventoryCard } from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import type { RarityTier } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { stripTagHashes } from '@/lib/tags';

import { WikiCard } from './wiki-card';
import { CardDetailsModal } from './cards/card-details-modal';

const PAGE_LIMIT = 60;
const SEARCH_DEBOUNCE_MS = 300;

/** Inventory row → the shape `WikiCard` renders. */
function toDisplayCard(row: PublicInventoryCard): DisplayCard {
  const card = row.card;
  return {
    id: card.id,
    wikiTitle: card.wikiTitle,
    displayTitle: card.displayTitle,
    snippet: card.snippet,
    imageUrl: card.imageUrl,
    rarity: card.rarity as RarityTier,
    rarityLabel: card.rarityLabel,
    raritySlug: card.raritySlug,
    atk: card.atk,
    def: card.def,
    power: card.power,
    pageviews: card.pageviews,
    categories: [],
    pageUrl: `https://en.wikipedia.org/wiki/${card.wikiTitle.replace(/ /g, '_')}`,
    isFavorite: false,
    acquiredAt: row.acquiredAt,
    degraded: [],
    isSensitive: card.isSensitive,
  };
}

export function ProfileCollectionTab({ userId }: { userId: string }) {
  const [cards, setCards] = useState<PublicInventoryCard[]>([]);
  const [userTags, setUserTags] = useState<string[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [details, setDetails] = useState<DisplayCard | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(
    async (nextOffset: number, append: boolean) => {
      setError(null);
      setIsLoading(true);
      try {
        const result = await getPublicInventory(userId, {
          q: debouncedSearch,
          tag,
          limit: PAGE_LIMIT,
          offset: nextOffset,
        });
        setCards((prev) => (append ? [...prev, ...result.cards] : result.cards));
        setUserTags(result.userTags);
        setTotalCount(result.totalCount);
      } catch (cause) {
        setError(errorMessage(cause, 'Could not load that collection.'));
      } finally {
        setIsLoading(false);
      }
    },
    [userId, debouncedSearch, tag],
  );

  useEffect(() => {
    void load(0, false);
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
            placeholder="Search their collection…"
            aria-label="Search this collection"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        {userTags.length > 0 ? (
          <select
            value={tag ?? ''}
            onChange={(event) => setTag(event.target.value || null)}
            aria-label="Filter by tag"
            className="rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            <option value="">All tags</option>
            {userTags.map((entry) => (
              <option key={entry} value={entry}>
                #{stripTagHashes(entry)}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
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
                <WikiCard card={toDisplayCard(row)} onSelect={(selected) => setDetails(selected)} />
                {row.tags.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 px-0.5">
                    {row.tags.map((entry) => (
                      <span
                        key={entry}
                        className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-inset ring-surface-border"
                      >
                        #{stripTagHashes(entry)}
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
        <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
          <BookMarked className="h-9 w-9 text-slate-600" aria-hidden />
          <h2 className="text-lg font-semibold text-white">Nothing here yet</h2>
          <p className="max-w-md text-sm text-slate-400">
            {debouncedSearch || tag
              ? 'No cards match those filters.'
              : 'This binder is still empty.'}
          </p>
        </div>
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
