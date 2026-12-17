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
  const cards: CollectionCard[] = [];
  for (let page = 0; page < MAX_COLLECTION_PAGES; page += 1) {
    const payload = await getCollection({
      ...query,
      limit: COLLECTION_PAGE_SIZE,
      offset: cards.length,
    });
    cards.push(...payload.cards);
    const total = payload.filteredCount ?? payload.totalCount;
    if (payload.cards.length < COLLECTION_PAGE_SIZE || cards.length >= total) break;
  }
  return cards;
}
