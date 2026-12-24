/**
 * lib/server/catalogue-search.ts
 * ---------------------------------------------------------------------------
 * Keeps a Catalog search from reading half the database. The text indexes are
 * fast for most searches, but small words ("the of") are in so many cards that
 * checking them all took 20 s on the live site with 2.4 million cards.
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { capitalForms } from '@/lib/search-text';

/** Longest one try may take. */
export const SEARCH_TRY_MS = 2_000;

/** True when PostgreSQL stopped a query at its `statement_timeout`. */
export function tookTooLong(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { message, code, meta, cause } = error as Record<string, unknown>;
  if (code === '57014' || /statement timeout|57014/.test(String(message ?? ''))) return true;
  return /57014/.test(JSON.stringify([meta, cause]) ?? '');
}

/**
 * Runs one read with a time limit; null when it ran out. `inOrder` makes
 * PostgreSQL walk the sorted cards and stop at the end of the page, which is
 * quick exactly when the text index is slow: when many cards match.
 */
export async function withinTime<T>(
  query: () => Prisma.PrismaPromise<T>,
  inOrder = false,
): Promise<T | null> {
  try {
    const [, rows] = await prisma.$transaction([
      inOrder
        ? prisma.$executeRaw`SELECT set_config('statement_timeout', ${String(SEARCH_TRY_MS)}, true),
            set_config('enable_bitmapscan', 'off', true), set_config('enable_seqscan', 'off', true)`
        : prisma.$executeRaw`SELECT set_config('statement_timeout', ${String(SEARCH_TRY_MS)}, true)`,
      query(),
    ]);
    return rows;
  } catch (error) {
    if (tookTooLong(error)) return null;
    throw error;
  }
}

/** The first text after every text that starts with `start`, in the catalogue's byte order. */
function afterStart(start: string): string {
  const letters = [...start];
  const code = letters.pop()!.codePointAt(0)!;
  // Nothing is written with the codes just after U+D7FF, nor after the last one.
  const next = code === 0xd7ff ? 0xe000 : Math.min(code + 1, 0x10ffff);
  return letters.join('') + String.fromCodePoint(next);
}

/**
 * Cards whose title starts with the text, whatever its capitals. Asked for as
 * ranges: with `LIKE`, PostgreSQL still prefers the text index now and then.
 */
export function titleStartsWith(text: string): Prisma.CardWhereInput[] {
  return capitalForms(text).flatMap((form) => {
    const range = { gte: form, lt: afterStart(form) };
    return [{ displayTitle: range }, { wikiTitle: range }];
  });
}

/** The same cards in SQL. */
export function titleStartsWithSql(text: string): Prisma.Sql {
  return Prisma.join(
    capitalForms(text).map((form) => {
      const end = afterStart(form);
      return Prisma.sql`("displayTitle" >= ${form} AND "displayTitle" < ${end})
        OR ("wikiTitle" >= ${form} AND "wikiTitle" < ${end})`;
    }),
    ' OR ',
  );
}
