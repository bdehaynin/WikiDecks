/**
 * lib/server/catalogue-title-matches.ts
 * ---------------------------------------------------------------------------
 * The full catalogue only finds titles by how they start: "spider man" gave one
 * album and no Spider-Man, "beatles" no "The Beatles". These are the playable
 * cards with the search anywhere in the title, or written another way.
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { cardSearch, searchesInside, typedText } from '@/lib/search-text';
import type { TitleMatch } from './catalogue-browse';
import { withinTime } from './catalogue-search';
import { plainMatches } from './plain-search';

/** Most cards added to one search: the most read ones. */
const LIMIT = 200;
/** The next pages of a search must hold the same cards. */
const KEPT_MS = 60_000;
const KEPT_SEARCHES = 50;

const kept = new Map<string, { expires: number; found: Promise<TitleMatch[]> }>();

async function read(typed: string, rarities: readonly RarityTier[]): Promise<TitleMatch[]> {
  const search = cardSearch(typed);
  const columns = Prisma.sql`c."wikiTitle", c.rarity::text AS rarity, c.pageviews, c.atk`;
  // Compared as the enum: a cast to text would skip the rarity index.
  const chosen =
    rarities.length && rarities.length < RARITY_TIERS.length
      ? Prisma.sql`AND c.rarity IN (${Prisma.join(rarities.map((tier) => Prisma.sql`${tier}::"Rarity"`))})`
      : Prisma.empty;
  const asTyped = async () => {
    if (!searchesInside(search)) return [];
    const query = () => prisma.$queryRaw<TitleMatch[]>`
      SELECT ${columns} FROM cards c
      WHERE c."displayTitle" ILIKE ${`%${search}%`} ${chosen}
      ORDER BY c.pageviews DESC LIMIT ${LIMIT}`;
    return (await withinTime(query)) ?? (await withinTime(query, true)) ?? [];
  };
  const writtenOtherwise = async () => {
    const ids = await plainMatches(typed, 'catalogue');
    if (!ids.length) return [];
    return prisma.$queryRaw<TitleMatch[]>`
      SELECT ${columns} FROM cards c WHERE c.id IN (${Prisma.join(ids)}) ${chosen}`;
  };
  const found = (await Promise.all([asTyped(), writtenOtherwise()])).flat();
  return [...new Map(found.map((card) => [card.wikiTitle, card])).values()];
}

/** A bonus to the full catalogue: never throws. */
export async function catalogueTitleMatches(
  query: string,
  rarities: readonly RarityTier[],
): Promise<TitleMatch[]> {
  const typed = typedText(query);
  if (typed.length < 2) return [];
  const key = JSON.stringify([typed.toLowerCase(), [...rarities].sort()]);
  let entry = kept.get(key);
  if (!entry || entry.expires < Date.now()) {
    if (kept.size >= KEPT_SEARCHES) kept.delete(kept.keys().next().value!);
    entry = { expires: Date.now() + KEPT_MS, found: read(typed, rarities) };
    kept.delete(key);
    kept.set(key, entry);
  }
  try {
    return await entry.found;
  } catch (error) {
    kept.delete(key);
    console.warn('[catalog/index] only titles that start with the search:', error);
    return [];
  }
}
