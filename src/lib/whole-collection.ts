/**
 * lib/whole-collection.ts
 * ---------------------------------------------------------------------------
 * Every copy the signed-in player owns that matches a collection query, read
 * page by page from /api/collection.
 *
 * Views that pick from the player's cards (trade-up, duel and battle decks,
 * auction listings) used to read one page of 200 copies. The collection lists
 * rarest first, so a big collection's Commons fell past that page: a player
 * with 413 copies saw "Common (0)" in the trade-up panel. Paging is stable
 * because every collection sort ends on the copy id.
 *
 * A call made while an identical one is still loading shares its requests:
 * /duels mounts five pickers at once, which would otherwise download the
 * whole collection five times. Once a load settles the next call reads
 * afresh, so a reload after a craft or trade still sees the new copies.
 */

import { getCollection, type CollectionCard, type CollectionQuery } from '@/lib/api-client';

/** The collection API's largest page. */
export const COLLECTION_PAGE_SIZE = 500;
/** Stop after this many pages (100,000 copies) whatever the server says. */
const MAX_COLLECTION_PAGES = 200;
/** Pages asked for together after the first one. */
const PAGES_AT_ONCE = 4;

const inFlight = new Map<string, Promise<CollectionCard[]>>();

export function getWholeCollection(
  query: Omit<CollectionQuery, 'limit' | 'offset'> = {},
): Promise<CollectionCard[]> {
  const key = JSON.stringify(query);
  let load = inFlight.get(key);
  if (!load) {
    load = readEveryPage(query).finally(() => inFlight.delete(key));
    inFlight.set(key, load);
  }
  // Each caller gets its own array, so no view can change another's list.
  return load.then((cards) => [...cards]);
}

async function readEveryPage(
  query: Omit<CollectionQuery, 'limit' | 'offset'>,
): Promise<CollectionCard[]> {
  const readPage = (page: number) =>
    getCollection({
      ...query,
      // The filter menus' content outweighs the cards in a big collection.
      facets: false,
      limit: COLLECTION_PAGE_SIZE,
      offset: page * COLLECTION_PAGE_SIZE,
    });
  const first = await readPage(0);
  const cards = [...first.cards];
  if (first.cards.length < COLLECTION_PAGE_SIZE) return cards;
  const total = first.filteredCount ?? first.totalCount;
  const pages = Math.min(Math.ceil(total / COLLECTION_PAGE_SIZE), MAX_COLLECTION_PAGES);
  for (let page = 1; page < pages; page += PAGES_AT_ONCE) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(PAGES_AT_ONCE, pages - page) }, (_, i) => readPage(page + i)),
    );
    for (const payload of batch) cards.push(...payload.cards);
  }
  return cards;
}
