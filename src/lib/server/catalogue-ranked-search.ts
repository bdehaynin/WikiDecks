/**
 * lib/server/catalogue-ranked-search.ts
 * ---------------------------------------------------------------------------
 * Finds what a Catalog search is about, best answer first (rules in `search-rank.ts`). Reads the
 * playable cards, which include nearly every well-read article, and the full index of articles
 * by how their title starts.
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { normalizedTitle } from '@/lib/catalogue-browse';
import { computeAtk, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import {
  rankTitles,
  score,
  titleFitter,
  worthShowing,
  type Ranked,
  type TitleFit,
} from '@/lib/search-rank';
import { cardSearch, likeLiteral, plainText, searchesInside, typedText } from '@/lib/search-text';
import { decodeBrowseChunk, type BrowseChunk } from './catalogue-browse-chunks';
import { withinTime } from './catalogue-search';
import { plainMatches, plainTitleSql } from './plain-search';

/** Most cards one read brings: the most read ones. Past this the count shows a "+". */
export const RANKED_LIMIT = 1_000;
/** Most cards that only hold the letters inside a word. */
const INSIDE_LIMIT = 200;
/** Parts of the full index read for one search, 1,024 titles each, the rarest first. */
const INDEX_CHUNKS = 12;
/** The rarities whose titles can all be read in time: 200,000 cards of 4 million. */
const POPULAR: readonly RarityTier[] = ['LEGENDARY', 'ULTRA_RARE', 'SUPER_RARE'];
/** The rarities whose titles can all be compared letter by letter (0.3 s). */
const FAMOUS: readonly RarityTier[] = ['LEGENDARY', 'ULTRA_RARE'];
/** With an answer this good (see `score`), no famous title written another way is missing. */
const GOOD_ANSWER = 15_000;
/** The next pages of a search must hold the same cards. */
const KEPT_MS = 60_000;
const KEPT_SEARCHES = 50;

export interface RankedArticle extends Ranked {
  /** Of the index; negative for a card found by its title only. */
  pageId: number;
  rarity: RarityTier;
  atk: number;
  /** Known to be a playable card. */
  playable: boolean;
}
export interface RankedSearch {
  articles: RankedArticle[];
  /** There are more than these. */
  capped: boolean;
}

type CardRow = { wikiTitle: string; rarity: RarityTier; pageviews: number; atk: number };
type Found = { rows: CardRow[]; capped: boolean; popularOnly?: boolean };

const COLUMNS = Prisma.sql`c."wikiTitle", c.rarity::text AS rarity, c.pageviews, c.atk`;

/** Compared as the enum: a cast to text would skip the rarity index. */
function among(rarities: readonly RarityTier[]): Prisma.Sql {
  return Prisma.sql`rarity IN (${Prisma.join(rarities.map((tier) => Prisma.sql`${tier}::"Rarity"`))})`;
}

/** The words of a search as PostgreSQL patterns: each must start a word, or be a whole one. */
export function wordPatterns(typed: string, whole: boolean): { long: string[]; short: string[] } {
  const words = [...new Set(typed.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])].slice(0, 8);
  const pattern = (word: string) => (whole ? `\\m${word}(s|es)?\\M` : `\\m${word}`);
  return {
    long: words.filter(searchesInside).map(pattern),
    short: words.filter((word) => !searchesInside(word)).map(pattern),
  };
}

/** Cards with every word of the search in the title, the most read first. */
async function readWords(
  typed: string,
  rarities: readonly RarityTier[],
  whole: boolean,
  popularOnly = false,
): Promise<Found> {
  const { long, short } = wordPatterns(typed, whole);
  if (!long.length && !short.length) return { rows: [], capped: false };
  const all = rarities.length === RARITY_TIERS.length;
  const answer = (rows: CardRow[]) => ({ rows, capped: rows.length === RANKED_LIMIT });
  if (long.length && !popularOnly) {
    const conditions = [
      ...long.map((word) => Prisma.sql`c."displayTitle" ~* ${word}`),
      // Joined to nothing, so that the text index is not asked for a word in half of the titles.
      ...short.map((word) => Prisma.sql`(c."displayTitle" || '') ~* ${word}`),
      ...(all ? [] : [Prisma.sql`c.${among(rarities)}`]),
    ];
    const rows = await withinTime(
      () => prisma.$queryRaw<CardRow[]>`
        SELECT ${COLUMNS} FROM cards c WHERE ${Prisma.join(conditions, ' AND ')}
        ORDER BY c.pageviews DESC LIMIT ${RANKED_LIMIT}`,
      'textIndex',
    );
    if (rows) return answer(rows);
  }
  // "U2" or "the": too short or too common for the text index. The popular cards' titles are all
  // read from the rarity index instead, in a tenth of a second.
  const popular = POPULAR.filter((tier) => rarities.includes(tier));
  if (!popular.length) return { rows: [], capped: true };
  const conditions = [...long, ...short].map((word) => Prisma.sql`"displayTitle" ~* ${word}`);
  const rows = await withinTime(
    () => prisma.$queryRaw<CardRow[]>`
      SELECT ${COLUMNS} FROM (
        SELECT id FROM cards
        WHERE ${among(popular)} AND ${Prisma.join(conditions, ' AND ')} OFFSET 0
      ) found JOIN cards c ON c.id = found.id
      ORDER BY c.pageviews DESC LIMIT ${RANKED_LIMIT}`,
  );
  return { rows: rows ?? [], capped: true, popularOnly: true };
}

/** The same title typed another way: "pokemon", "spiderman". */
async function readOtherSpellings(
  typed: string,
  rarities: readonly RarityTier[],
): Promise<CardRow[]> {
  const ids = await plainMatches(typed);
  if (!ids.length) return [];
  return prisma.$queryRaw<CardRow[]>`
    SELECT ${COLUMNS} FROM cards c WHERE c.id IN (${Prisma.join(ids)}) AND c.${among(rarities)}`;
}

/** Famous titles that match without their spaces and points: "acdc", "jrr tolkien", "jayz". */
async function readJoined(typed: string, rarities: readonly RarityTier[]): Promise<CardRow[]> {
  const joined = plainText(typed).replaceAll(' ', '');
  const famous = FAMOUS.filter((tier) => rarities.includes(tier));
  if (!searchesInside(joined) || !famous.length) return [];
  const title = plainTitleSql(Prisma.sql`"displayTitle"`);
  const rows = await withinTime(
    () => prisma.$queryRaw<CardRow[]>`
      SELECT ${COLUMNS} FROM (
        SELECT id FROM cards WHERE ${among(famous)}
          AND replace(${title}, ' ', '') LIKE ${`%${likeLiteral(joined)}%`} OFFSET 0
      ) found JOIN cards c ON c.id = found.id
      ORDER BY c.pageviews DESC LIMIT ${INSIDE_LIMIT}`,
  );
  return rows ?? [];
}

/** Cards with the letters anywhere in the title. */
async function readInside(typed: string, rarities: readonly RarityTier[]): Promise<Found> {
  const search = cardSearch(typed);
  if (!searchesInside(search)) return { rows: [], capped: false };
  const rows = await withinTime(
    () => prisma.$queryRaw<CardRow[]>`
      SELECT ${COLUMNS} FROM cards c
      WHERE c."displayTitle" ILIKE ${`%${search}%`} AND c.${among(rarities)}
      ORDER BY c.pageviews DESC LIMIT ${INSIDE_LIMIT}`,
    'textIndex',
  );
  return { rows: rows ?? [], capped: !rows || rows.length === INSIDE_LIMIT };
}

/** Articles of the full index whose title starts with the search. */
async function readIndex(
  typed: string,
  rarities: readonly RarityTier[],
  snapshotId: string | null,
): Promise<{ articles: Omit<RankedArticle, 'fit'>[]; capped: boolean }> {
  if (!snapshotId) return { articles: [], capped: false };
  const lower = Buffer.from(normalizedTitle(typed), 'utf8').toString('hex');
  const upper = lower + 'g';
  const chunks = await prisma.$queryRawUnsafe<BrowseChunk[]>(
    `SELECT * FROM catalogue_browse_chunks
     WHERE snapshot_id=$1 AND sort='name' AND rarity=ANY($2::text[]) AND last_key >= $3 AND first_key < $4
     ORDER BY array_position($5::text[], rarity), chunk_index LIMIT ${INDEX_CHUNKS + 1}`,
    snapshotId,
    [...rarities],
    lower,
    upper,
    [...RARITY_TIERS].reverse(),
  );
  return {
    capped: chunks.length > INDEX_CHUNKS,
    articles: chunks.slice(0, INDEX_CHUNKS).flatMap((chunk) =>
      decodeBrowseChunk(chunk)
        .filter((row) => row[0] >= lower && row[0] < upper)
        .map(([, pageId, wikiTitle, pageviews, bytes]) => ({
          pageId,
          wikiTitle,
          pageviews,
          rarity: chunk.rarity,
          atk: computeAtk(bytes, chunk.rarity),
          playable: false,
        })),
    ),
  };
}

async function search(
  typed: string,
  rarities: readonly RarityTier[],
  snapshotId: string | null,
  /** What the search without a rarity filter shows; null to decide it here. */
  chosen: Set<TitleFit> | null,
): Promise<RankedSearch & { fits: Set<TitleFit> }> {
  const fitOf = titleFitter(typed);
  const found = new Map<string, RankedArticle>();
  const add = (rows: CardRow[]) => {
    for (const row of rows) {
      const title = row.wikiTitle.replace(/_/g, ' ');
      const known = found.get(title);
      // The index has the page number and today's rarity.
      if (known) known.playable = true;
      else {
        const fit = fitOf(title);
        found.set(title, { ...row, pageId: -found.size - 1, fit, playable: true });
      }
    }
  };
  const [index, words, others] = await Promise.all([
    readIndex(typed, rarities, snapshotId),
    readWords(typed, rarities, chosen !== null && !chosen.has('starts')),
    readOtherSpellings(typed, rarities),
  ]);
  for (const article of index.articles) {
    const title = article.wikiTitle.replace(/_/g, ' ');
    found.set(title, { ...article, fit: fitOf(title) });
  }
  add(words.rows);
  add(others);
  let capped = index.capped || words.capped;
  const answered = [...found.values()].some(
    (one) => one.fit !== 'inside' && score(one) >= GOOD_ANSWER,
  );
  if (!answered) add(await readJoined(typed, rarities));

  let fits = chosen ?? worthShowing([...found.values()]);
  if (fits.has('inside')) {
    const inside = await readInside(typed, rarities);
    add(inside.rows);
    capped ||= inside.capped;
    fits = new Set<TitleFit>(['inside', 'exact', 'named', 'words', 'loose', 'starts']);
  } else if (chosen === null && words.capped && !fits.has('starts')) {
    // Room taken by titles that are not shown: ask again for whole words only.
    const whole = await readWords(typed, rarities, true, words.popularOnly);
    add(whole.rows);
    capped = index.capped || whole.capped;
  }
  const articles = [...found.values()].filter((article) => fits.has(article.fit));
  return { articles: rankTitles(articles, typed), capped, fits };
}

const kept = new Map<string, { expires: number; found: ReturnType<typeof search> }>();

function remember(key: string, read: () => ReturnType<typeof search>): ReturnType<typeof search> {
  const entry = kept.get(key);
  if (entry && entry.expires > Date.now()) return entry.found;
  kept.delete(key);
  if (kept.size >= KEPT_SEARCHES) kept.delete(kept.keys().next().value!);
  const found = read();
  kept.set(key, { expires: Date.now() + KEPT_MS, found });
  found.catch(() => {
    if (kept.get(key)?.found === found) kept.delete(key);
  });
  return found;
}

/** Every article worth showing for a search, best first. `rarities` empty is all of them. */
export async function rankedSearch(
  query: string,
  rarities: readonly RarityTier[],
  snapshotId: string | null,
): Promise<RankedSearch> {
  const typed = typedText(query);
  if (!typed) return { articles: [], capped: false };
  const key = [snapshotId, typed.toLowerCase()];
  const all = await remember(JSON.stringify(key), () =>
    search(typed, RARITY_TIERS, snapshotId, null),
  );
  const tiers = RARITY_TIERS.filter((tier) => rarities.includes(tier));
  if (!tiers.length || tiers.length === RARITY_TIERS.length) return all;
  if (!all.capped)
    return { articles: all.articles.filter((one) => tiers.includes(one.rarity)), capped: false };
  return remember(JSON.stringify([...key, tiers]), () =>
    search(typed, tiers, snapshotId, all.fits),
  );
}
