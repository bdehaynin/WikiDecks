import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { computeAtk, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { normalizedTitle, type IndexedCatalogueSort } from '@/lib/catalogue-browse';
import { compareRanked } from '@/lib/search-rank';
import { typedText } from '@/lib/search-text';
import { decodeBrowseChunk, type BrowseChunk, type BrowseRow } from './catalogue-browse-chunks';
import { rankedSearch, type RankedArticle } from './catalogue-ranked-search';
import { getActiveSourceIndex } from './catalogue-source-index';

const tierOrder = [...RARITY_TIERS].reverse();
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

const cursorSchema = z.object({
  snapshot: z.string().regex(/^[a-f0-9]{32}$/),
  filter: z.string().length(64),
  key: z.string().min(1).max(4096),
  tier: z.enum(RARITY_TIERS),
  /** Of a search: how many articles came before. */
  at: z.number().int().min(1).optional(),
});
export class CatalogueCursorError extends Error {}

const encodeCursor = (cursor: z.infer<typeof cursorSchema>) =>
  Buffer.from(JSON.stringify(cursor)).toString('base64url');

const byName = (a: RankedArticle, b: RankedArticle) => {
  const [first, second] = [normalizedTitle(a.wikiTitle), normalizedTitle(b.wikiTitle)];
  return first < second ? -1 : first > second ? 1 : a.wikiTitle < b.wikiTitle ? -1 : 1;
};
const SEARCH_ORDERS = {
  best: compareRanked,
  rarity: (a: RankedArticle, b: RankedArticle) =>
    tierOrder.indexOf(a.rarity) - tierOrder.indexOf(b.rarity) || compareRanked(a, b),
  'name-asc': byName,
  'name-desc': (a: RankedArticle, b: RankedArticle) => byName(b, a),
};

export async function browseCatalogue(options: {
  q: string;
  rarities: RarityTier[];
  sort: IndexedCatalogueSort;
  limit: number;
  cursor?: string | null;
}) {
  const index = await getActiveSourceIndex();
  if (!index || !(await isCatalogueBrowseReady(index.id))) return null;
  const tiers = tierOrder.filter(
    (tier) => !options.rarities.length || options.rarities.includes(tier),
  );
  const q = typedText(options.q);
  if (q && options.sort.startsWith('atk'))
    throw new CatalogueCursorError('Choose name or rarity sorting when searching article titles.');
  const sort = options.sort.startsWith('atk') ? 'atk' : 'name';
  // Without a search there is no best match.
  const byRarity = options.sort === 'rarity' || options.sort === 'best';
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
  if (q) {
    const { articles, capped } = await rankedSearch(q, options.rarities, index.id);
    const sorted = [...articles].sort(SEARCH_ORDERS[options.sort as keyof typeof SEARCH_ORDERS]);
    // By title, so that no card shows twice if one more was found in between.
    const place = after ? sorted.findIndex((article) => article.wikiTitle === after.key) + 1 : 0;
    const start = place || (after?.at ?? 0);
    const shown = sorted.slice(start, start + limit);
    const last = shown.at(-1);
    return {
      snapshotId: index.id,
      countByRarity: Object.fromEntries(
        RARITY_TIERS.map((tier) => [tier, articles.filter((one) => one.rarity === tier).length]),
      ) as Record<RarityTier, number>,
      totalCount: articles.length,
      totalCountCapped: capped,
      articles: shown.map(({ pageId, wikiTitle, rarity, pageviews, atk }) => ({
        pageId,
        wikiTitle,
        rarity,
        pageviews,
        atk,
        card: null,
      })),
      nextCursor:
        last && start + limit < sorted.length
          ? encodeCursor({
              snapshot: index.id,
              filter,
              key: last.wikiTitle,
              tier: last.rarity,
              at: start + limit,
            })
          : null,
    };
  }
  const countByRarity = index.counts;
  type Candidate = { row: BrowseRow; tier: RarityTier };
  const readTier = async (tier: RarityTier): Promise<Candidate[]> => {
    const key = after && (!byRarity || tier === after.tier) ? after.key : null;
    const chunks = await prisma.$queryRawUnsafe<BrowseChunk[]>(
      `SELECT * FROM catalogue_browse_chunks WHERE snapshot_id=$1 AND sort=$2 AND rarity=$3
      AND ($4::text IS NULL OR ${descending ? 'first_key <' : 'last_key >'} $4)
      ORDER BY chunk_index ${descending ? 'DESC' : 'ASC'} LIMIT 2`,
      index.id,
      sort,
      tier,
      key,
    );
    const isAfter = (row: BrowseRow) => !key || (descending ? row[0] < key : row[0] > key);
    const rows = chunks.flatMap(decodeBrowseChunk).filter(isAfter);
    rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    if (descending) rows.reverse();
    return rows.slice(0, limit + 1).map((row) => ({ row, tier }));
  };
  const candidates: Candidate[] = [];
  if (byRarity) {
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
    if (byRarity && a.tier !== b.tier) return tierOrder.indexOf(a.tier) - tierOrder.indexOf(b.tier);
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
      atk: computeAtk(row[4], tier),
      card: null,
    })),
    nextCursor:
      candidates.length > limit && last
        ? encodeCursor({ snapshot: index.id, filter, key: last.row[0], tier: last.tier })
        : null,
  };
}
