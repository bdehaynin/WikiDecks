/**
 * lib/server/scoped-search.ts
 * ---------------------------------------------------------------------------
 * The Catalog's search rules (`search-rank.ts`) for the few cards one list holds: a collection, the
 * open lots, a wishlist, a set. Such a list may not hold the thing itself, so the article named like
 * the search is looked up too: with no Rome on sale, "rome" still does not mean Romelu Lukaku.
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { otherNames } from '@/lib/search-nicknames';
import { rankTitles, score, titleFitter, worthShowing, type Ranked } from '@/lib/search-rank';
import { capitalForms, likeLiteral, plainText, typedText } from '@/lib/search-text';
import { meaningsOf, wordPatterns } from './catalogue-ranked-search';
import { plainTitleSql } from './plain-search';

/** Most cards one search gives back, the best ones. */
const MATCH_LIMIT = 2_000;

/** Whose cards: found by card id, or by article title where a card may not exist yet. */
export type SearchScope =
  | { ownedBy: string }
  | { soldBy: string }
  | { onSale: true }
  | { wishedBy: string }
  | { memberOf: string };

type Row = { key: string; title: string; pageviews: number };

function scopeSql(scope: SearchScope): { key: Prisma.Sql; title: Prisma.Sql; from: Prisma.Sql } {
  if ('wishedBy' in scope) {
    const title = Prisma.sql`w."wikiTitle"`;
    return {
      key: title,
      title,
      from: Prisma.sql`profile_wishlist w LEFT JOIN cards c ON c."wikiTitle" = w."wikiTitle"
        WHERE w."userId" = ${scope.wishedBy}`,
    };
  }
  if ('memberOf' in scope) {
    const title = Prisma.sql`m.wiki_title`;
    return {
      key: title,
      title,
      from: Prisma.sql`collection_set_state state
        JOIN collection_set_members m
          ON m.snapshot_id = state.active_snapshot_id AND m.set_title = ${scope.memberOf}
        LEFT JOIN cards c ON c."wikiTitle" = m.wiki_title
        WHERE state.id = 1`,
    };
  }
  const ids =
    'ownedBy' in scope
      ? Prisma.sql`SELECT "cardId" FROM user_cards WHERE "userId" = ${scope.ownedBy}`
      : 'soldBy' in scope
        ? Prisma.sql`SELECT "cardId" FROM auctions WHERE "sellerId" = ${scope.soldBy}`
        : Prisma.sql`SELECT "cardId" FROM auctions WHERE status = 'ACTIVE'`;
  return {
    key: Prisma.sql`c.id`,
    title: Prisma.sql`c."displayTitle"`,
    from: Prisma.sql`cards c WHERE c.id IN (${ids})`,
  };
}

/** Titles with the letters of the search: together, or each of its words somewhere. */
async function readTitles(typed: string, scope: SearchScope): Promise<Row[]> {
  const { key, title, from } = scopeSql(scope);
  const words = plainText(typed).split(' ').filter(Boolean);
  const holds = (word: string) => `%${likeLiteral(word)}%`;
  const match = words.length
    ? Prisma.sql`replace(plain, ' ', '') LIKE ${holds(words.join(''))}
        OR (${Prisma.join(
          words.map((word) => Prisma.sql`plain LIKE ${holds(word)}`),
          ' AND ',
        )})`
    : // Punctuation alone has no plain form.
      Prisma.sql`title ILIKE ${holds(typed)}`;
  return prisma.$queryRaw<Row[]>`
    SELECT key, title, pageviews FROM (
      SELECT ${key} AS key, ${title} AS title, COALESCE(c.pageviews, 0) AS pageviews,
        ${plainTitleSql(title)} AS plain
      FROM ${from} OFFSET 0
    ) listed WHERE ${match}`;
}

/** Cards whose summary or set says it, the most read first: for a search that is in no title. */
async function readDescriptions(
  typed: string,
  scope: SearchScope,
  finishedWord: boolean,
): Promise<Row[]> {
  const { long, short } = wordPatterns(typed, finishedWord);
  const words = [...long, ...short];
  if (!words.length) return [];
  const { key, title, from } = scopeSql(scope);
  const said = words.map((word) => Prisma.sql`said ~* ${word}`);
  return prisma.$queryRaw<Row[]>`
    SELECT key, title, pageviews FROM (
      SELECT ${key} AS key, ${title} AS title, COALESCE(c.pageviews, 0) AS pageviews,
        concat_ws(' ', c.snippet, c."primaryCategory") AS said
      FROM ${from} OFFSET 0
    ) listed WHERE ${Prisma.join(said, ' AND ')} ORDER BY pageviews DESC, title`;
}

/** The article with the search itself for a title, wherever its card is. */
async function readNamesake(typed: string): Promise<Ranked[]> {
  const forms = capitalForms(typed);
  const cards = await prisma.card.findMany({
    where: { wikiTitle: { in: [...forms, ...forms.map((form) => `The ${form}`)] } },
    select: { wikiTitle: true, pageviews: true },
  });
  const fitOf = titleFitter(typed);
  return cards.map((card) => ({ ...card, fit: fitOf(card.wikiTitle) }));
}

/**
 * The cards of a list worth showing for a search, best first, as card ids or (for a wishlist or a
 * set) article titles. Null when nothing was typed: the list is then not filtered.
 */
export async function searchWithin(
  query: string | null | undefined,
  scope: SearchScope,
): Promise<string[] | null> {
  const typed = typedText(query).slice(0, 100);
  if (!typed) return null;
  const own = await answersTo(typed, scope);
  // The list may only lack it: whether "rom" or "einstien" is something is asked of all cards.
  const others =
    own.titled.length && !otherNames(typed).length ? [] : await meaningsOf(typed, null);
  const meant = await Promise.all(others.map((one) => answersTo(one.text, scope)));
  const found = meant.flatMap((answer) => answer.titled);
  // "uk" means the United Kingdom, so it is no longer the start of Ukraine.
  const typedFound = found.length ? own.titled.filter((one) => one.fit !== 'starts') : own.titled;
  const best = new Map<string, Match>();
  for (const one of [...typedFound, ...found]) {
    const before = best.get(one.key);
    if (!before || score(one) > score(before)) best.set(one.key, one);
  }
  const keys = (found: readonly Row[]) => found.slice(0, MATCH_LIMIT).map((one) => one.key);
  if (best.size) return keys(rankTitles([...best.values()], typed));

  const described = await readDescriptions(typed, scope, own.finishedWord);
  return keys(described.length ? described : own.inside);
}

type Match = Row & Ranked;

/** The titles of a list that answer one search. */
async function answersTo(typed: string, scope: SearchScope) {
  const [rows, namesakes] = await Promise.all([readTitles(typed, scope), readNamesake(typed)]);
  const fitOf = titleFitter(typed);
  const found = rows.map((row) => ({ ...row, wikiTitle: row.title, fit: fitOf(row.title) }));
  const fits = worthShowing([...found, ...namesakes]);
  const shown = found.filter((one) => fits.has(one.fit));
  const inside = fits.has('inside');
  return {
    titled: inside ? [] : shown,
    inside: inside ? rankTitles(shown, typed) : [],
    finishedWord: !fits.has('starts') && namesakes.length > 0,
  };
}

/** Puts rows in the order of `searchWithin`; rows of one card keep theirs. */
export function inFoundOrder<T>(
  rows: readonly T[],
  found: readonly string[],
  keyOf: (row: T) => string,
): T[] {
  const place = new Map(found.map((key, index) => [key, index]));
  const at = (row: T) => place.get(keyOf(row)) ?? found.length;
  return [...rows].sort((a, b) => at(a) - at(b));
}
