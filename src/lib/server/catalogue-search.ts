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
import { tookTooLong } from './transaction-errors';
import { capitalForms } from '@/lib/search-text';

/** Longest one try may take. */
export const SEARCH_TRY_MS = 2_000;

/** Searches one server runs at once: a server has ten connections, and the other pages need some. */
export const SEARCH_SLOTS = 4;

/** Longest a search waits for its turn. */
export const SEARCH_TURN_MS = 5_000;

let running = 0;
const waiting: Array<() => void> = [];

/** Runs `search` when one of the slots is free; `busy` when none came free in time. */
export async function takeSearchTurn<T, B>(search: () => Promise<T>, busy: B): Promise<T | B> {
  if (running >= SEARCH_SLOTS) {
    const myTurn = await new Promise<boolean>((resolve) => {
      const start = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(start), 1);
        resolve(false);
      }, SEARCH_TURN_MS);
      waiting.push(start);
    });
    if (!myTurn) return busy;
  } else {
    running += 1;
  }
  try {
    return await search();
  } finally {
    // The slot goes straight to the next in line, if there is one.
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/**
 * Runs one read with a time limit; null when it ran out, or when too many searches are running. The plan
 * `inOrder` makes PostgreSQL walk the sorted cards and stop at the end of the page, which is
 * quick exactly when the text index is slow: when many cards match. `textIndex` keeps it off that
 * walk, which it wrongly chose for "cat": 11 s instead of 1.
 */
export async function withinTime<T>(
  query: () => Prisma.PrismaPromise<T>,
  plan: 'any' | 'inOrder' | 'textIndex' = 'any',
): Promise<T | null> {
  try {
    return await takeSearchTurn(async () => {
      const [, rows] = await prisma.$transaction([
        plan === 'inOrder'
          ? prisma.$executeRaw`SELECT set_config('statement_timeout', ${String(SEARCH_TRY_MS)}, true),
              set_config('enable_bitmapscan', 'off', true), set_config('enable_seqscan', 'off', true)`
          : plan === 'textIndex'
            ? prisma.$executeRaw`SELECT set_config('statement_timeout', ${String(SEARCH_TRY_MS)}, true),
                set_config('enable_indexscan', 'off', true), set_config('enable_seqscan', 'off', true)`
            : prisma.$executeRaw`SELECT set_config('statement_timeout', ${String(SEARCH_TRY_MS)}, true)`,
        query(),
      ]);
      return rows;
    }, null);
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
