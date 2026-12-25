/**
 * lib/server/plain-search.ts
 * ---------------------------------------------------------------------------
 * "Pokemon" finds "Pokémon", "spider man" finds "Spider-Man" and "mcdonalds"
 * finds "McDonald's". Titles keep Wikipedia's accents and punctuation, players
 * mostly type without them, or in one word ("spiderman"): next to the search as typed, this one compares the
 * plain forms (`plainText`).
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { PLAIN_TRANSLATE, plainText, titleSpellings } from '@/lib/search-text';
import { takeSearchTurn } from './catalogue-search';

/** Most cards one search adds, the most read articles first. */
const MATCH_LIMIT = 500;
/** With this many titles as typed in the catalogue, the search already works. */
const ENOUGH_AS_TYPED = 60;
/** These matches are a bonus: the search itself never waits longer for them, all tries together. */
const TIME_LIMIT_MS = 1_500;

/** Where to look: the whole catalogue, or the few cards a list can show. */
export type PlainScope =
  'catalogue' | 'auctions' | { soldBy: string } | { ownedBy: string } | { wishedBy: string };

/** The plain form of a title in SQL, to compare with `plainPattern`. */
export function plainTitleSql(title: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`regexp_replace(
    translate(lower(${title}), ${PLAIN_TRANSLATE.from}, ${PLAIN_TRANSLATE.to}), ' +', ' ', 'g')`;
}

/** The `LIKE` pattern for `plainTitleSql`, or null when it cannot help. */
export function plainPattern(typed: string | null | undefined): string | null {
  const search = plainText((typed ?? '').slice(0, 100));
  if (search.length < 3 || !/[a-z]/.test(search)) return null;
  return `%${search.replace(/[\\%]/g, '\\$&')}%`;
}

/** What a title may put between two words that players type with a space. */
const SEPARATORS = ['-', '\u2013', '. ', ': ', ', ', '/', ' & '];

/** "spiderman" as "spider-man" and "spider man": two parts of three letters or more. */
function splitForms(word: string): string[] {
  const cuts = Array.from({ length: Math.max(word.length - 5, 0) }, (_, index) => index + 3);
  return cuts.flatMap((cut) =>
    ['-', ' '].map((separator) => word.slice(0, cut) + separator + word.slice(cut)),
  );
}

/**
 * What to ask the title index for. It holds titles as written, so it gets the
 * ways one long word can be written, and the whole title is checked on those.
 * A short word is in too many titles for that: only its other spellings are asked
 * for, and the whole phrase.
 */
export function writtenForms(words: readonly string[]): string[] {
  const longest = [...words].sort((a, b) => b.length - a.length)[0] ?? '';
  if (longest.length < 3 && words.length < 2) return [];
  if (words.length === 1) return [...titleSpellings(longest), ...splitForms(longest)];
  if (longest.length >= 5) return [longest, ...titleSpellings(longest)];
  // "paul e funk" is "Paul E. Funk".
  const initials = words.map((word) => (/^[a-z]$/.test(word) ? `${word}.` : word)).join(' ');
  return [
    ...SEPARATORS.map((separator) => words.join(separator)),
    ...(words.some((word) => /^[a-z]$/.test(word)) ? [initials] : []),
    ...titleSpellings(longest),
  ];
}

/**
 * The other words of a search, as the title index can look for them. With only its longest word,
 * "david lee football" read all 34,656 football titles (4 s on the live catalogue); with "david" too
 * it is instant. A title that writes a word in some other way ("O'Brien") is missed, so a search
 * that finds nothing asks again without them.
 */
export function otherWords(words: readonly string[]): string[] {
  return [...new Set(words)]
    .filter((word) => word.length >= 3)
    .sort((a, b) => b.length - a.length)
    .slice(1, 4);
}

function scopeSql(scope: PlainScope, pattern: string): Prisma.Sql | null {
  if (scope === 'auctions') {
    return Prisma.sql`c.id IN (SELECT "cardId" FROM auctions WHERE status = 'ACTIVE')`;
  }
  if (typeof scope === 'object') {
    if ('soldBy' in scope) {
      return Prisma.sql`c.id IN (SELECT "cardId" FROM auctions WHERE "sellerId" = ${scope.soldBy})`;
    }
    return 'ownedBy' in scope
      ? Prisma.sql`c.id IN (SELECT "cardId" FROM user_cards WHERE "userId" = ${scope.ownedBy})`
      : Prisma.sql`c.id IN (SELECT "cardId" FROM profile_wishlist WHERE "userId" = ${scope.wishedBy})`;
  }
  const written = writtenForms(pattern.match(/[a-z0-9]+/g) ?? []);
  if (written.length === 0) return null;
  const spellings = written.map((text) => `%${text}%`);
  return Prisma.sql`c."displayTitle" ILIKE ANY (${spellings})
    AND (SELECT COUNT(*) FROM (
      SELECT 1 FROM cards WHERE "displayTitle" ILIKE ${pattern} LIMIT ${ENOUGH_AS_TYPED}
    ) typed) < ${ENOUGH_AS_TYPED}`;
}

/** Ids of the cards a search misses only by how the title is written. Never throws. */
export async function plainMatches(
  typed: string | null | undefined,
  scope: PlainScope,
): Promise<string[]> {
  const pattern = plainPattern(typed);
  const within = pattern ? scopeSql(scope, pattern) : null;
  if (!pattern || !within) return [];
  const title = plainTitleSql(Prisma.sql`c."displayTitle"`);
  // One long word can also be two in the title.
  const matches = /^%[a-z0-9]{6,}%$/.test(pattern)
    ? Prisma.sql`(${title} LIKE ${pattern} OR replace(${title}, ' ', '') LIKE ${pattern})`
    : Prisma.sql`${title} LIKE ${pattern}`;
  const others = scope === 'catalogue' ? otherWords(pattern.match(/[a-z0-9]+/g) ?? []) : [];
  const allWords = others.map((word) => {
    const spellings = [word, ...titleSpellings(word)].map((text) => `%${text}%`);
    return Prisma.sql` AND c."displayTitle" ILIKE ANY (${spellings})`;
  });
  try {
    let until = 0;
    const ask = async (extra: Prisma.Sql, among = within) => {
      const left = Math.max(until - Date.now(), 100);
      const [, rows] = await prisma.$transaction([
        prisma.$executeRaw`SELECT set_config('statement_timeout', ${String(left)}, true)`,
        prisma.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM cards c
        WHERE ${among}${extra} AND ${matches}
          AND c."displayTitle" NOT ILIKE ${pattern}
        ORDER BY c.pageviews DESC LIMIT ${MATCH_LIMIT}`,
      ]);
      return rows.map((row) => row.id);
    };
    const search = async () => {
      until = Date.now() + TIME_LIMIT_MS;
      let found = others.length ? await ask(Prisma.join(allWords, '')) : [];
      if (!found.length) found = await ask(Prisma.empty);
      // "Champs-Élysées" has two accents in its longest word: its other word finds it.
      const second = others[0];
      if (!found.length && second && second.length >= 5) {
        found = await ask(Prisma.empty, Prisma.sql`c."displayTitle" ILIKE ${`%${second}%`}`);
      }
      return found;
    };
    // A player's own cards or the open lots are few: only a search of all cards waits its turn.
    return await (scope === 'catalogue' ? takeSearchTurn(search, []) : search());
  } catch (error) {
    console.warn('[plain-search] skipped:', error);
    return [];
  }
}
