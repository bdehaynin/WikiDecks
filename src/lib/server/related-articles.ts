import 'server-only';

import { isMaintenanceCategory } from '@/lib/categories/popular';
import { prisma } from '@/lib/prisma';

/** A deck lock or a group start waits no longer than this for wrong options. */
const RELATED_TIMEOUT_MS = 1_500;
/** Categories and neighbours read per card: enough to choose three from. */
const CATEGORIES_PER_CARD = 8;
const ARTICLES_PER_CARD = 40;

/** Held by millions of people, and they say nothing about the subject. */
const TOO_BROAD = /^(?:living people|\d{1,4}s? (?:births|deaths)|year of (?:birth|death)\b.*)$/i;

/**
 * Short descriptions of articles that share a category with each card, by card
 * id: a seamount's wrong options are other volcanoes and banks (see
 * `articleQuestions`). Reads the category index. Best effort: without them a
 * question borrows from random articles.
 */
export async function relatedDescriptions(
  cardIds: readonly string[],
): Promise<Map<string, string[]>> {
  const related = new Map<string, string[]>();
  if (!cardIds.length) return related;
  try {
    const cards = await prisma.card.findMany({
      where: { id: { in: [...cardIds] } },
      select: { id: true, displayTitle: true, categoryKeys: true },
    });
    const asked = cards
      .map(({ id, categoryKeys }) => ({
        id,
        keys: categoryKeys
          .filter((key) => !isMaintenanceCategory(key) && !TOO_BROAD.test(key))
          .slice(0, CATEGORIES_PER_CARD),
      }))
      .filter(({ keys }) => keys.length);
    if (!asked.length) return related;
    const [, rows] = await prisma.$transaction([
      // PostgreSQL cannot see how common the categories are, and with a LIMIT it chose to read the
      // cards table from its start: 41 s against 0.4 s for six cards on the live site.
      prisma.$executeRaw`
        SELECT set_config('statement_timeout', ${String(RELATED_TIMEOUT_MS)}, true),
          set_config('enable_seqscan', 'off', true), set_config('enable_indexscan', 'off', true)`,
      prisma.$queryRaw<{ id: string; title: string; description: string }[]>`
        SELECT asked."id", near."displayTitle" AS "title", near."snippet" AS "description"
        FROM jsonb_to_recordset(${JSON.stringify(asked)}::jsonb) AS asked("id" text, "keys" text[])
        CROSS JOIN LATERAL (
          SELECT c."displayTitle", c."snippet" FROM "cards" c
          WHERE c."categoryKeys" && asked."keys" AND c."id" <> asked."id"
            AND c."snippet" <> '' AND NOT c."isSensitive"
          LIMIT ${ARTICLES_PER_CARD}
        ) AS near`,
    ]);
    const titles = new Map(cards.map(({ id, displayTitle }) => [id, displayTitle]));
    for (const { id, title, description } of rows) {
      if (sameSubject(titles.get(id) ?? '', title)) continue;
      const list = related.get(id);
      if (list) list.push(description);
      else related.set(id, [description]);
    }
  } catch (error) {
    console.error('[wiki-battles] related articles failed:', error);
  }
  return related;
}

/** A bayonet's description is also true of the "Knife bayonet": never a wrong option there. */
function sameSubject(one: string, other: string): boolean {
  const words = (title: string): string[] => title.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  const [fewer, more] = [words(one), words(other)].sort((a, b) => a.length - b.length);
  return fewer!.length > 0 && fewer!.every((word) => more!.includes(word));
}
