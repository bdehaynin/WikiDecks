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
const chunkCache = new Map<string, SourceIndexArticle[]>();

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
