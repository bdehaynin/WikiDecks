import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { computeAtk, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { normalizedTitle, type IndexedCatalogueSort } from '@/lib/catalogue-browse';
import { plainText, typedText } from '@/lib/search-text';
import { getActiveSourceIndex } from './catalogue-source-index';

const tierOrder = [...RARITY_TIERS].reverse();
const storedRowSchema = z.tuple([
  z.number().int().positive(),
  z.string().min(1).max(512),
  z.number().int().nonnegative(),
  z.number().int().min(500),
]);
export type BrowseRow = [key: string, pageId: number, title: string, views: number, bytes: number];
export interface BrowseChunk {
  snapshot_id: string;
  sort: string;
  rarity: RarityTier;
  chunk_index: number;
  card_count: number;
  first_key: string;
  last_key: string;
  raw_bytes: number;
  sha256: string;
  payload: Uint8Array;
}
const decodedCache = new Map<string, BrowseRow[]>();
export function decodeBrowseChunk(chunk: BrowseChunk): BrowseRow[] {
  const key = `${chunk.snapshot_id}:${chunk.sort}:${chunk.rarity}:${chunk.chunk_index}:${chunk.sha256}`;
  const cached = decodedCache.get(key);
  if (cached) return cached;
  if (createHash('sha256').update(chunk.payload).digest('hex') !== chunk.sha256)
    throw new Error('Browse checksum mismatch');
  const raw = inflateSync(chunk.payload, { maxOutputLength: 2 * 1024 * 1024 });
  if (raw.length !== chunk.raw_bytes) throw new Error('Browse length mismatch');
  const stored = z
    .array(storedRowSchema)
    .min(1)
    .max(1024)
    .parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)));
  const rows: BrowseRow[] = stored.map((row) => {
    const name =
      Buffer.from(normalizedTitle(row[1]), 'utf8').toString('hex') +
      '!' +
      String(row[0]).padStart(12, '0');
    const key =
      chunk.sort === 'atk'
        ? String(computeAtk(row[3], chunk.rarity)).padStart(6, '0') + ':' + name
        : name;
    return [key, ...row];
  });
  if (
    rows.length !== chunk.card_count ||
    rows[0]![0] !== chunk.first_key ||
    rows.at(-1)![0] !== chunk.last_key ||
    rows.some((row, n) => n > 0 && row[0] <= rows[n - 1]![0])
  )
    throw new Error('Invalid browse ordering');
  if (decodedCache.size >= 24) decodedCache.delete(decodedCache.keys().next().value!);
  decodedCache.set(key, rows);
  return rows;
}

export async function isCatalogueBrowseReady(snapshotId: string): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<
      { snapshot_id: string }[]
    >`SELECT snapshot_id FROM catalogue_browse_snapshots WHERE snapshot_id=${snapshotId} AND status='ready'`;
    return rows.length === 1;
  } catch (error) {
    if ((error as { meta?: { code?: string } }).meta?.code === '42P01') return false;
    throw error;
  }
}

/** A card found by its title rather than in the index. */
export interface TitleMatch {
  wikiTitle: string;
  rarity: RarityTier;
  pageviews: number;
  atk: number;
}

/** A key and a number of its own: cards do not hold the page number, and real ones are positive. */
function insideRow({ wikiTitle, pageviews }: TitleMatch): BrowseRow {
  const hash = createHash('sha256').update(wikiTitle).digest().readUInt32BE(0);
  const number = -(hash % 2_147_483_647) - 1;
  const key =
    Buffer.from(normalizedTitle(wikiTitle.replace(/_/g, ' ')), 'utf8').toString('hex') +
    '!' +
    number;
  return [key, number, wikiTitle, pageviews, 0];
}

/**
 * By rarity, the titles that start with the search come first in each rarity: "Paris" before
 * "Catacombs of Paris". Then those that start with it written another way ("The Beatles",
 * "Spider-Man"), then the rest. "~" sorts after every key of the index.
 */
function closestFirst(row: BrowseRow, search: string): BrowseRow {
  const title = plainText(row[2]).replace(/^(the|an?) /, '');
  const [key, ...rest] = row;
  return [`~${title.startsWith(search) ? 0 : 1}${key}`, ...rest];
}

const cursorSchema = z.object({
  snapshot: z.string().regex(/^[a-f0-9]{32}$/),
  filter: z.string().length(64),
  key: z.string().min(1).max(4096),
  tier: z.enum(RARITY_TIERS),
});
export class CatalogueCursorError extends Error {}

export async function browseCatalogue(options: {
  q: string;
  rarities: RarityTier[];
  sort: IndexedCatalogueSort;
  limit: number;
  cursor?: string | null;
  /** Playable cards that hold the search anywhere in the title (see `catalogue-title-matches.ts`). */
  inside?: readonly TitleMatch[];
}) {
  const index = await getActiveSourceIndex();
  if (!index || !(await isCatalogueBrowseReady(index.id))) return null;
  const tiers = tierOrder.filter(
    (tier) => !options.rarities.length || options.rarities.includes(tier),
  );
  const q = normalizedTitle(typedText(options.q).trim());
  // The index looks titles up by their start, never by an unbounded blob scan. Playable cards with
  // the search further on come in `inside`.
  if (q && options.sort.startsWith('atk'))
    throw new CatalogueCursorError('Choose name or rarity sorting when searching article titles.');
  const sort = options.sort.startsWith('atk') ? 'atk' : 'name';
  const descending = options.sort.endsWith('desc');
  const limit = Math.min(100, Math.max(1, options.limit));
  const filter = createHash('sha256')
    .update(JSON.stringify([q, tiers, options.sort]))
    .digest('hex');
  let after: z.infer<typeof cursorSchema> | null = null;
  if (options.cursor) {
    if (options.cursor.length > 8000) throw new CatalogueCursorError('Invalid catalog cursor.');
    try {
      after = cursorSchema.parse(
        JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8')),
      );
    } catch {
      throw new CatalogueCursorError('Invalid catalog cursor.');
    }
    if (after.snapshot !== index.id || after.filter !== filter || !tiers.includes(after.tier))
      throw new CatalogueCursorError('The catalog or filters changed. Start from the first page.');
  }
  const lower = Buffer.from(q, 'utf8').toString('hex');
  const upper = lower + 'g';
  const inside = (q ? (options.inside ?? []) : [])
    .filter((card) => tiers.includes(card.rarity))
    .map((card) => ({ row: insideRow(card), tier: card.rarity, atk: card.atk }))
    .filter(({ row }) => row[0] < lower || row[0] >= upper)
    .map((match) =>
      options.sort === 'rarity'
        ? { ...match, row: closestFirst(match.row, plainText(options.q)) }
        : match,
    );
  const insideAtk = new Map(inside.map(({ row, atk }) => [row[1], atk]));
  let countByRarity = { ...index.counts };
  if (q) {
    const interior = await prisma.$queryRawUnsafe<{ rarity: RarityTier; count: number }[]>(
      `SELECT rarity,COALESCE(SUM(card_count),0)::int AS count FROM catalogue_browse_chunks WHERE snapshot_id=$1 AND sort='name' AND first_key >= $2 AND last_key < $3 GROUP BY rarity`,
      index.id,
      lower,
      upper,
    );
    const boundaries = await prisma.$queryRawUnsafe<BrowseChunk[]>(
      `SELECT * FROM catalogue_browse_chunks WHERE snapshot_id=$1 AND sort='name' AND last_key >= $2 AND first_key < $3 AND (first_key < $2 OR last_key >= $3)`,
      index.id,
      lower,
      upper,
    );
    countByRarity = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, 0])) as Record<
      RarityTier,
      number
    >;
    for (const row of interior) countByRarity[row.rarity] += row.count;
    for (const chunk of boundaries)
      countByRarity[chunk.rarity] += decodeBrowseChunk(chunk).filter(
        (row) => row[0] >= lower && row[0] < upper,
      ).length;
    for (const { tier } of inside) countByRarity[tier] += 1;
  }
  type Candidate = { row: BrowseRow; tier: RarityTier };
  const readTier = async (tier: RarityTier): Promise<Candidate[]> => {
    const key = after && (options.sort !== 'rarity' || tier === after.tier) ? after.key : null;
    const chunks = await prisma.$queryRawUnsafe<BrowseChunk[]>(
      `SELECT * FROM catalogue_browse_chunks WHERE snapshot_id=$1 AND sort=$2 AND rarity=$3
      AND ($4::text IS NULL OR ${descending ? 'first_key <' : 'last_key >'} $4)
      AND ($5::text IS NULL OR (last_key >= $5 AND first_key < $6))
      ORDER BY chunk_index ${descending ? 'DESC' : 'ASC'} LIMIT 2`,
      index.id,
      sort,
      tier,
      key,
      q ? lower : null,
      upper,
    );
    const isAfter = (row: BrowseRow) => !key || (descending ? row[0] < key : row[0] > key);
    const rows = chunks
      .flatMap(decodeBrowseChunk)
      .filter((row) => isAfter(row) && (!q || (row[0] >= lower && row[0] < upper)));
    const others = inside.filter((match) => match.tier === tier && isAfter(match.row));
    if (others.length) {
      rows.push(...others.map((match) => match.row));
      rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    }
    if (descending) rows.reverse();
    return rows.slice(0, limit + 1).map((row) => ({ row, tier }));
  };
  const candidates: Candidate[] = [];
  if (options.sort === 'rarity') {
    // Rarest first: once the page is full, the tiers below cannot appear on it, so they are not read.
    for (const tier of tiers) {
      if (after && tierOrder.indexOf(tier) < tierOrder.indexOf(after.tier)) continue;
      candidates.push(...(await readTier(tier)));
      if (candidates.length > limit) break;
    }
  } else {
    candidates.push(...(await Promise.all(tiers.map(readTier))).flat());
  }
  candidates.sort((a, b) => {
    if (options.sort === 'rarity' && a.tier !== b.tier)
      return tierOrder.indexOf(a.tier) - tierOrder.indexOf(b.tier);
    return (a.row[0] < b.row[0] ? -1 : a.row[0] > b.row[0] ? 1 : 0) * (descending ? -1 : 1);
  });
  const page = candidates.slice(0, limit);
  const last = page.at(-1);
  const filteredCountByRarity = Object.fromEntries(
    RARITY_TIERS.map((tier) => [tier, tiers.includes(tier) ? countByRarity[tier] : 0]),
  ) as Record<RarityTier, number>;
  return {
    snapshotId: index.id,
    countByRarity: filteredCountByRarity,
    totalCount: Object.values(filteredCountByRarity).reduce((sum, count) => sum + count, 0),
    articles: page.map(({ row, tier }) => ({
      pageId: row[1],
      wikiTitle: row[2],
      rarity: tier,
      pageviews: row[3],
      atk: insideAtk.get(row[1]) ?? computeAtk(row[4], tier),
      card: null,
    })),
    nextCursor:
      candidates.length > limit && last
        ? Buffer.from(
            JSON.stringify({ snapshot: index.id, filter, key: last.row[0], tier: last.tier }),
          ).toString('base64url')
        : null,
  };
}
