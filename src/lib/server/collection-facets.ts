import { Prisma } from '@/generated/prisma/client';
import { isTopicalCategory } from '@/lib/categories/popular';
import { prisma } from '@/lib/prisma';
import { uniqueTags } from '@/lib/tags';

export interface CollectionFacets {
  userTags: string[];
  userCollections: string[];
  userCollectionCounts: Record<string, number>;
}

export const NO_FACETS: CollectionFacets = {
  userTags: [],
  userCollections: [],
  userCollectionCounts: {},
};

/**
 * What the filter menus of a player's collection offer: their tags, and the
 * sets their cards belong to with the number of copies. Grouped in Postgres,
 * so only unique labels travel, whatever the size of the collection.
 */
export async function collectionFacets(userId: string): Promise<CollectionFacets> {
  const facets = await prisma.$queryRaw<
    { kind: 'tag' | 'category'; value: string; count: number }[]
  >(Prisma.sql`
    SELECT 'tag'::text AS kind, tag AS value, COUNT(*)::int AS count
    FROM "user_cards" AS uc
    CROSS JOIN LATERAL unnest(uc."tags") AS tag
    WHERE uc."userId" = ${userId}
    GROUP BY tag
    UNION ALL
    SELECT 'category'::text AS kind, c."primaryCategory" AS value, COUNT(*)::int AS count
    FROM "user_cards" AS uc
    JOIN "cards" AS c ON c."id" = uc."cardId"
    WHERE uc."userId" = ${userId}
      AND c."primaryCategory" IS NOT NULL
    GROUP BY c."primaryCategory"
  `);
  const categories = facets
    .filter((facet) => facet.kind === 'category' && isTopicalCategory(facet.value))
    .sort((a, b) => a.value.localeCompare(b.value));
  return {
    userTags: uniqueTags(
      facets
        .filter((facet) => facet.kind === 'tag')
        .map((facet) => facet.value)
        .sort((a, b) => a.localeCompare(b)),
    ),
    userCollections: categories.map((facet) => facet.value),
    userCollectionCounts: Object.fromEntries(categories.map((facet) => [facet.value, facet.count])),
  };
}
