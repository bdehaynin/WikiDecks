import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';

/**
 * Every spelling a player uses for the given tags. "fire" and "Fire" are one
 * tag everywhere in the game, but a list column compares case by case, so a
 * filter needs all of them.
 */
export async function tagCasings(userId: string, tags: readonly string[]): Promise<string[]> {
  if (tags.length === 0) return [];
  const rows = await prisma.$queryRaw<Array<{ tag: string }>>(Prisma.sql`
    SELECT DISTINCT tag FROM user_cards uc CROSS JOIN LATERAL unnest(uc.tags) tag
    WHERE uc."userId" = ${userId}
      AND lower(tag) = ANY(${tags.map((tag) => tag.toLowerCase())}::text[])
  `);
  return [...new Set([...tags, ...rows.map((row) => row.tag).filter(Boolean)])];
}
