/** Server-side source index, enabled only for the explicitly configured Neon branch. */
import { createHash, randomInt } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { validateRarityThresholds } from '@/lib/cards/rarity';

export function getSourceIndexBranchKey(): 'vercel-preview' | 'production' | null {
  if (
    process.env.VERCEL_ENV === 'production' &&
    process.env.NEON_BRANCH === 'production' &&
    process.env.WIKIDECKS_SOURCE_INDEX_ENABLED === 'true'
  ) {
    return 'production';
  }
  if (
    process.env.VERCEL_ENV !== 'production' &&
    (process.env.VERCEL_ENV === 'preview' || process.env.NEON_BRANCH === 'vercel-preview')
  ) {
    return 'vercel-preview';
  }
  return null;
}

const indexSchema = z.object({
  id: z.string(),
  eligibleArticles: z.number().int().positive(),
  chunkSize: z.literal(4096),
  counts: z.record(z.enum(RARITY_TIERS), z.number().int().positive()),
  thresholds: z.array(
    z.object({ rarity: z.enum(RARITY_TIERS), minPageviews: z.number().int().nonnegative() }),
  ),
  windowStart: z.coerce.date(),
  windowEnd: z.coerce.date(),
});
export type SourceIndex = z.infer<typeof indexSchema>;
let cached: { expires: number; value: SourceIndex | null } | undefined;
let inFlight: Promise<SourceIndex | null> | undefined;

export async function getActiveSourceIndex(): Promise<SourceIndex | null> {
  const branchKey = getSourceIndexBranchKey();
  if (!branchKey) return null;
  if (cached && cached.expires > Date.now()) return cached.value;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const rows = await prisma.$queryRaw<unknown[]>`
      SELECT s.id, s.eligible_articles AS "eligibleArticles", s.chunk_size AS "chunkSize",
        s.count_by_rarity AS counts, s.thresholds, s.window_start AS "windowStart", s.window_end AS "windowEnd"
      FROM catalogue_index_state c JOIN catalogue_index_snapshots s ON s.id=c.active_snapshot_id
      WHERE c.id=1 AND c.branch_key=${branchKey} AND s.status='ready'
    `;
    const index = rows[0] ? indexSchema.parse(rows[0]) : null;
    if (index) {
      validateRarityThresholds(index.thresholds);
      if (
        Object.values(index.counts).reduce((sum, count) => sum + count, 0) !==
          index.eligibleArticles ||
        index.windowEnd.getTime() - index.windowStart.getTime() !== 29 * 86_400_000
      ) {
        throw new Error('Source index metadata failed its coverage check.');
      }
    }
    cached = { expires: Date.now() + 60_000, value: index };
    return index;
  })()
    .catch((error: unknown) => {
      // Old Preview deployments may legitimately predate the index migration.
      const code = (error as { meta?: { code?: string } })?.meta?.code;
      if (code === '42P01') return null;
      throw error;
    })
    .finally(() => {
      inFlight = undefined;
    });
  return inFlight;
}

export async function getEnvironmentCardProfileOptions() {
  const index = await getActiveSourceIndex();
  return index
    ? {
        rarityThresholds: index.thresholds,
        pageviewDays: 30,
        endDate: index.windowEnd,
        sourceIndexSnapshotId: index.id,
      }
    : {};
}

export interface SourceIndexArticle {
  pageId: number;
  wikiTitle: string;
  views: number;
  articleBytes: number;
}
export interface ThemedSourceIndexArticle extends SourceIndexArticle {
  rarity: RarityTier;
  themeRank: number;
  sourceRank: number;
}
const chunkCache = new Map<string, SourceIndexArticle[]>();
const themedCountsCache = new Map<
  string,
  { expires: number; counts: Partial<Record<RarityTier, number>> }
>();

export function decodeSourceIndexChunk(
  payload: Uint8Array,
  expectedHash: string,
  expectedCount: number,
  rawBytes: number,
): SourceIndexArticle[] {
  if (createHash('sha256').update(payload).digest('hex') !== expectedHash)
    throw new Error('Source chunk checksum mismatch.');
  const raw = inflateSync(payload, { maxOutputLength: 4 * 1024 * 1024 });
  if (raw.length !== rawBytes) throw new Error('Source chunk length mismatch.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  if (!text.endsWith('\n')) throw new Error('Truncated source chunk.');
  const articles = text
    .slice(0, -1)
    .split('\n')
    .map((line) => {
      const columns = line.split('\t');
      const [pageId, views, articleBytes] = columns.slice(0, 3).map(Number);
      if (
        columns.length !== 4 ||
        !columns.slice(0, 3).every((value) => /^\d+$/.test(value)) ||
        !Number.isSafeInteger(pageId) ||
        pageId! <= 0 ||
        !Number.isSafeInteger(views) ||
        views! < 0 ||
        !Number.isSafeInteger(articleBytes) ||
        articleBytes! < 500 ||
        !columns[3]
      ) {
        throw new Error('Invalid source chunk article.');
      }
      return {
        pageId: pageId!,
        views: views!,
        articleBytes: articleBytes!,
        wikiTitle: columns[3].replace(/_/g, ' '),
      };
    });
  if (articles.length !== expectedCount || expectedCount < 1 || expectedCount > 4096)
    throw new Error('Source chunk count mismatch.');
  return articles;
}

export async function getSourceIndexArticleAtRank(
  rarity: RarityTier,
  rank: number,
): Promise<SourceIndexArticle | null> {
  const index = await getActiveSourceIndex();
  if (!index) return null;
  if (!Number.isInteger(rank) || rank < 0 || rank >= index.counts[rarity])
    throw new Error('Invalid source rank.');
  const chunkIndex = Math.floor(rank / index.chunkSize);
  const key = `${index.id}:${rarity}:${chunkIndex}`;
  let articles = chunkCache.get(key);
  if (!articles) {
    const rows = await prisma.$queryRaw<
      { payload: Uint8Array; sha256: string; cardCount: number; rawBytes: number }[]
    >`
      SELECT payload, sha256, card_count AS "cardCount", raw_bytes AS "rawBytes"
      FROM catalogue_index_chunks WHERE snapshot_id=${index.id} AND rarity=${rarity} AND chunk_index=${chunkIndex}
    `;
    const chunk = rows[0];
    if (!chunk) throw new Error('Ready source index is missing a chunk.');
    articles = decodeSourceIndexChunk(chunk.payload, chunk.sha256, chunk.cardCount, chunk.rawBytes);
    if (chunkCache.size >= 64) chunkCache.delete(chunkCache.keys().next().value!);
    chunkCache.set(key, articles);
  }
  const article = articles[rank % index.chunkSize];
  if (!article) throw new Error('Ready source index is missing an article rank.');
  return article;
}

export async function sampleSourceIndexArticle(
  rarity: RarityTier,
  chooseRank = randomInt,
): Promise<SourceIndexArticle | null> {
  const index = await getActiveSourceIndex();
  if (!index) return null;
  return getSourceIndexArticleAtRank(rarity, chooseRank(index.counts[rarity]));
}

/** Number of indexed source articles currently assigned to a themed pack. */
export async function getThemedSourceIndexCounts(
  packSlug: string,
): Promise<Partial<Record<RarityTier, number>>> {
  const index = await getActiveSourceIndex();
  if (!index) return {};
  const branchKey = getSourceIndexBranchKey();
  if (!branchKey) return {};
  const cacheKey = `${index.id}:${packSlug}`;
  const cachedCounts = themedCountsCache.get(cacheKey);
  if (cachedCounts && cachedCounts.expires > Date.now()) return cachedCounts.counts;
  const rows = await prisma.$queryRaw<Array<{ rarity: RarityTier; count: number }>>`
    SELECT counts.rarity, counts."articleCount" AS count
    FROM "themed_pack_taxonomy_state" AS state
    JOIN "themed_pack_source_counts" AS counts
      ON counts.version = state."activeVersion"
     AND counts."snapshotId" = ${index.id}
     AND counts."packSlug" = ${packSlug}
    JOIN catalogue_index_state AS source_state
      ON source_state.id = 1 AND source_state.branch_key = ${branchKey}
     AND source_state.active_snapshot_id = counts."snapshotId"
    WHERE state.id = 1
  `;
  const counts: Partial<Record<RarityTier, number>> = {};
  for (const row of rows) counts[row.rarity] = Number(row.count);
  if (themedCountsCache.size >= 256)
    themedCountsCache.delete(themedCountsCache.keys().next().value!);
  themedCountsCache.set(cacheKey, { expires: Date.now() + 60_000, counts });
  return counts;
}

/** Sample a random article uniformly from one theme's complete source pool. */
export async function sampleThemedSourceIndexArticle(
  packSlug: string,
  random: () => number = Math.random,
  usedRanks: Set<string> = new Set(),
): Promise<ThemedSourceIndexArticle | null> {
  const themeChunkSize = 8_192;
  const index = await getActiveSourceIndex();
  if (!index) return null;
  const counts = await getThemedSourceIndexCounts(packSlug);
  const usedByRarity = new Map<RarityTier, number[]>();
  for (const key of usedRanks) {
    const [rarity, rankText] = key.split(':');
    if (!RARITY_TIERS.includes(rarity as RarityTier)) continue;
    const ranks = usedByRarity.get(rarity as RarityTier) ?? [];
    ranks.push(Number(rankText));
    usedByRarity.set(rarity as RarityTier, ranks);
  }
  for (const ranks of usedByRarity.values()) ranks.sort((a, b) => a - b);

  const availableCounts = RARITY_TIERS.map((rarity) => ({
    rarity,
    count: Math.max(0, (counts[rarity] ?? 0) - (usedByRarity.get(rarity)?.length ?? 0)),
  }));
  const total = availableCounts.reduce((sum, entry) => sum + entry.count, 0);
  if (total === 0) return null;
  let position = Math.min(Math.floor(random() * total), total - 1);
  let rarity: RarityTier = 'COMMON';
  let themeRank = 0;
  for (const entry of availableCounts) {
    if (position >= entry.count) {
      position -= entry.count;
      continue;
    }
    rarity = entry.rarity;
    themeRank = position;
    for (const used of usedByRarity.get(rarity) ?? []) {
      if (used <= themeRank) themeRank += 1;
      else break;
    }
    break;
  }
  const branchKey = getSourceIndexBranchKey();
  if (!branchKey) return null;
  const rows = await prisma.$queryRaw<Array<{ sourceRank: number }>>`
    SELECT themed."sourceRanks"[${(themeRank % themeChunkSize) + 1}] AS "sourceRank"
    FROM "themed_pack_source_chunks" AS themed
    JOIN "themed_pack_taxonomy_state" AS state
      ON state.id = 1 AND state."activeVersion" = themed.version
    JOIN catalogue_index_state AS source_state
      ON source_state.id = 1 AND source_state.branch_key = ${branchKey}
     AND source_state.active_snapshot_id = themed."snapshotId"
    WHERE themed."snapshotId" = ${index.id}
      AND themed."packSlug" = ${packSlug}
      AND themed.rarity = ${rarity}::"Rarity"
      AND themed."chunkIndex" = ${Math.floor(themeRank / themeChunkSize)}
    LIMIT 1
  `;
  const sourceRank = rows[0]?.sourceRank;
  if (sourceRank === undefined) return null;
  usedRanks.add(`${rarity}:${themeRank}`);
  const article = await getSourceIndexArticleAtRank(rarity, sourceRank);
  return article ? { ...article, rarity, themeRank, sourceRank } : null;
}
