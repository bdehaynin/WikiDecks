/** Resumable publication of a complete local index to an explicitly verified Neon branch. */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Client } from 'pg';
import { z } from 'zod';
import { RARITY_TIERS, computeAtk, type RarityTier } from '../src/lib/scoring';
import { rarityForPageviews, validateRarityThresholds } from '../src/lib/cards/rarity';
import { assertSourceIndexTarget } from '../src/lib/server/source-index-import-guard';
import { decodeSourceIndexChunk } from '../src/lib/server/catalogue-source-index';
import { getPageviewSummary, getArticleMetrics } from '../src/lib/wikipedia';
import { SOURCE_INDEX_CARD_INTEGRITY_SQL } from '../src/lib/server/source-index-card-integrity';

const MIGRATION = '20261014190000_catalogue_source_index';
const PRODUCTION_MIGRATION = '20261015100000_catalogue_source_index_production';
const countSchema = z.record(z.enum(RARITY_TIERS), z.number().int().positive());
const exportSchema = z.object({
  snapshotId: z.string().regex(/^[a-f0-9]{32}$/),
  chunkSize: z.literal(4096),
  eligibleArticles: z.number().int().positive(),
  counts: countSchema,
  chunkCounts: countSchema,
  compressedBytes: z.number().int().positive(),
  chunksSha256: z.string().length(64),
  policy: z.object({
    thresholds: z.array(
      z.object({ rarity: z.enum(RARITY_TIERS), minPageviews: z.number().int().nonnegative() }),
    ),
    sourcesIdentity: z.string(),
    version: z.string(),
  }),
  sources: z.object({ month: z.string(), wikiDate: z.string(), sources: z.array(z.unknown()) }),
  windowStart: z.string(),
  windowEnd: z.string(),
});
const chunkSchema = z.object({
  snapshotId: z.string(),
  rarity: z.enum(RARITY_TIERS),
  chunkIndex: z.number().int().nonnegative(),
  cardCount: z.number().int().min(1).max(4096),
  rawBytes: z
    .number()
    .int()
    .positive()
    .max(4 * 1024 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  payload: z.string(),
});

function runPrisma(args: string[]) {
  const result = spawnSync(
    process.execPath,
    [path.resolve('node_modules/prisma/build/index.js'), ...args],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error('Preview migration command failed.');
}

async function main() {
  const target = process.argv.find((value) => value.startsWith('--target='))?.slice(9);
  const publicationTarget = target === undefined ? 'preview' : target;
  if (publicationTarget !== 'preview' && publicationTarget !== 'production') {
    throw new Error('Pass --target=preview or --target=production.');
  }
  const expectedHost = process.argv
    .find((value) => value.startsWith('--expected-host='))
    ?.split('=')[1];
  if (!expectedHost)
    throw new Error('Pass --expected-host=<independently verified direct database hostname>.');
  const connectionString = assertSourceIndexTarget(
    process.env,
    expectedHost,
    publicationTarget,
  );
  const client = new Client({
    connectionString,
    application_name: `wikidecks-${publicationTarget}-source-index`,
    connectionTimeoutMillis: 15_000,
    query_timeout: 60_000,
  });
  await client.connect();
  try {
    for (const migration of [
      MIGRATION,
      ...(publicationTarget === 'production' ? [PRODUCTION_MIGRATION] : []),
    ]) {
      const migrated = await client.query(
        'SELECT migration_name FROM _prisma_migrations WHERE migration_name=$1 AND finished_at IS NOT NULL',
        [migration],
      );
      if (migrated.rowCount === 0) {
        if (publicationTarget === 'production') {
          throw new Error(
            `Production migration ${migration} must be applied before publishing the source index.`,
          );
        }
        runPrisma(['db', 'execute', '--file', `prisma/migrations/${migration}/migration.sql`]);
        runPrisma(['migrate', 'resolve', '--applied', migration]);
      }
    }
    if (process.argv.includes('--migrate-only')) return;
    const directory = process.argv
      .find((value) => value.startsWith('--directory='))
      ?.slice('--directory='.length);
    if (!directory) throw new Error('Pass --directory=<completed local index>.');
    const artifact = exportSchema.parse(
      JSON.parse(await readFile(path.join(directory, 'export.json'), 'utf8')),
    );
    const verification = z
      .object({ passed: z.literal(true), sourcesIdentity: z.string() })
      .parse(JSON.parse(await readFile(path.join(directory, 'verification.json'), 'utf8')));
    if (verification.sourcesIdentity !== artifact.policy.sourcesIdentity)
      throw new Error('Verification belongs to another source snapshot.');
    validateRarityThresholds(artifact.policy.thresholds);
    if (
      Object.values(artifact.counts).reduce((sum, count) => sum + count, 0) !==
      artifact.eligibleArticles
    ) {
      throw new Error('Export coverage mismatch.');
    }
    const size = await client.query<{ bytes: string }>(
      'SELECT pg_database_size(current_database()) AS bytes',
    );
    const existingSnapshot = await client.query(
      'SELECT id,content_sha256 FROM catalogue_index_snapshots WHERE id=$1',
      [artifact.snapshotId],
    );
    if (
      existingSnapshot.rowCount === 0 &&
      Number(size.rows[0]?.bytes) + artifact.compressedBytes * 1.4 > 0.9 * 1024 ** 3
    ) {
      throw new Error('Database storage headroom is insufficient; no index upload was started.');
    }
    if (
      existingSnapshot.rows[0] &&
      existingSnapshot.rows[0].content_sha256 !== artifact.chunksSha256
    )
      throw new Error('Immutable snapshot identity mismatch.');
    await client.query(
      `INSERT INTO catalogue_index_snapshots
      (id,source_month,article_dump_date,window_start,window_end,eligible_articles,chunk_size,count_by_rarity,thresholds,sources_metadata,content_sha256,compressed_bytes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(id) DO NOTHING`,
      [
        artifact.snapshotId,
        artifact.sources.month,
        artifact.sources.wikiDate,
        artifact.windowStart,
        artifact.windowEnd,
        artifact.eligibleArticles,
        artifact.chunkSize,
        JSON.stringify(artifact.counts),
        JSON.stringify(artifact.policy.thresholds),
        JSON.stringify({
          ...artifact.sources,
          sourcesIdentity: artifact.policy.sourcesIdentity,
          rarityPolicyVersion: artifact.policy.version,
          eligibilityVersion: 'mainspace-nonredirect-500bytes-no-disambiguation-v1',
        }),
        artifact.chunksSha256,
        artifact.compressedBytes,
      ],
    );
    const completed = await client.query<{
      rarity: RarityTier;
      chunk_index: number;
      sha256: string;
    }>('SELECT rarity,chunk_index,sha256 FROM catalogue_index_chunks WHERE snapshot_id=$1', [
      artifact.snapshotId,
    ]);
    const known = new Map(
      completed.rows.map((row) => [`${row.rarity}:${row.chunk_index}`, row.sha256]),
    );
    let uploaded = 0;
    let skipped = 0;
    const wholeHash = createHash('sha256');
    for await (const line of createInterface({
      input: createReadStream(path.join(directory, 'chunks.ndjson')),
      crlfDelay: Infinity,
    })) {
      wholeHash.update(line + '\n');
      const chunk = chunkSchema.parse(JSON.parse(line));
      if (chunk.snapshotId !== artifact.snapshotId)
        throw new Error('Chunk belongs to another snapshot.');
      const expectedCount = Math.min(
        artifact.chunkSize,
        artifact.counts[chunk.rarity] - chunk.chunkIndex * artifact.chunkSize,
      );
      if (chunk.cardCount !== expectedCount || expectedCount <= 0)
        throw new Error('Chunk rank coverage is invalid.');
      const payload = Buffer.from(chunk.payload, 'base64');
      decodeSourceIndexChunk(payload, chunk.sha256, chunk.cardCount, chunk.rawBytes);
      const key = `${chunk.rarity}:${chunk.chunkIndex}`;
      if (known.has(key)) {
        if (known.get(key) !== chunk.sha256)
          throw new Error('Previously uploaded chunk checksum differs.');
        skipped += 1;
      } else {
        await client.query(
          `INSERT INTO catalogue_index_chunks (snapshot_id,rarity,chunk_index,card_count,raw_bytes,sha256,payload)
          VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            chunk.snapshotId,
            chunk.rarity,
            chunk.chunkIndex,
            chunk.cardCount,
            chunk.rawBytes,
            chunk.sha256,
            payload,
          ],
        );
        uploaded += 1;
      }
      if ((uploaded + skipped) % 100 === 0)
        process.stdout.write(JSON.stringify({ stage: 'upload', uploaded, skipped }) + '\n');
    }
    if (wholeHash.digest('hex') !== artifact.chunksSha256)
      throw new Error('Whole export checksum mismatch; snapshot remains inactive.');
    const totals = await client.query<{
      rarity: RarityTier;
      articles: string;
      chunks: string;
      first: number;
      last: number;
    }>(
      `SELECT rarity,SUM(card_count) AS articles,COUNT(*) AS chunks,MIN(chunk_index) AS first,MAX(chunk_index) AS last
       FROM catalogue_index_chunks WHERE snapshot_id=$1 GROUP BY rarity`,
      [artifact.snapshotId],
    );
    if (
      totals.rowCount !== 6 ||
      totals.rows.some(
        (row) =>
          Number(row.articles) !== artifact.counts[row.rarity] ||
          Number(row.chunks) !== artifact.chunkCounts[row.rarity] ||
          row.first !== 0 ||
          row.last !== artifact.chunkCounts[row.rarity] - 1,
      )
    )
      throw new Error('Uploaded chunk coverage is incomplete.');

    const cards = await client.query<{ id: string; wikiTitle: string }>(
      'SELECT id,"wikiTitle" FROM cards ORDER BY id',
    );
    const lookup = spawnSync('python', ['scripts/lookup-catalogue-index.py', directory], {
      input: JSON.stringify(cards.rows.map((card) => card.wikiTitle)),
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    if (lookup.status !== 0) throw new Error('Existing-card source lookup failed.');
    const profiles = z
      .record(
        z.string(),
        z.object({
          views: z.number().int().nonnegative(),
          articleBytes: z.number().int().min(500),
          pageId: z.number().int(),
        }),
      )
      .parse(JSON.parse(lookup.stdout));
    const updates: { id: string; rarity: RarityTier; atk: number; views: number; bytes: number }[] =
      [];
    const missing = cards.rows.filter((card) => !profiles[card.wikiTitle]);
    if (missing.length > 50)
      throw new Error(
        'Too many stored cards are absent from the snapshot; investigate before activation.',
      );
    for (const card of missing) {
      const [views, metrics] = await Promise.all([
        getPageviewSummary(card.wikiTitle, {
          days: 30,
          endDate: new Date(artifact.windowEnd + 'T00:00:00Z'),
        }),
        getArticleMetrics(card.wikiTitle),
      ]);
      const article = metrics.get(card.wikiTitle) ?? [...metrics.values()][0];
      if (!article) throw new Error('Missing article metrics during source-index calibration.');
      profiles[card.wikiTitle] = {
        views: views.totalViews,
        articleBytes: article.sizeBytes,
        pageId: 0,
      };
    }
    for (const card of cards.rows) {
      const profile = profiles[card.wikiTitle]!;
      const rarity = rarityForPageviews(profile.views, artifact.policy.thresholds).rarity;
      updates.push({
        id: card.id,
        rarity,
        atk: computeAtk(profile.articleBytes, rarity),
        views: profile.views,
        bytes: profile.articleBytes,
      });
    }
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock(71301900)');
      const state = await client.query<{ branch_key: string }>(
        'SELECT branch_key FROM catalogue_index_state WHERE id=1 FOR UPDATE',
      );
      const expectedBranchKey = publicationTarget === 'preview' ? 'vercel-preview' : 'production';
      if (state.rows[0]?.branch_key !== expectedBranchKey) {
        throw new Error('Index state marker does not match the verified publication target.');
      }
      for (let offset = 0; offset < updates.length; offset += 500) {
        const batch = updates.slice(offset, offset + 500);
        const values: (string | number)[] = [artifact.snapshotId];
        const tuples = batch.map((row, index) => {
          values.push(row.id, row.rarity, row.atk, row.views, row.bytes);
          const start = index * 5 + 2;
          return `($${start}::text,$${start + 1}::text,$${start + 2}::int,$${start + 3}::int,$${start + 4}::int)`;
        });
        await client.query(
          `UPDATE cards c SET rarity=v.rarity::"Rarity",atk=v.atk,pageviews=v.views,"articleBytes"=v.bytes,
          stats_source_index_id=$1
          FROM (VALUES ${tuples.join(',')}) AS v(id,rarity,atk,views,bytes) WHERE c.id=v.id`,
          values,
        );
      }
      const integrity = await client.query<{ problems: string }>(SOURCE_INDEX_CARD_INTEGRITY_SQL);
      if (Number(integrity.rows[0]?.problems) !== 0)
        throw new Error('Card rarity caches failed validation; activation rolled back.');
      await client.query(
        "UPDATE catalogue_index_snapshots SET status='ready',activated_at=NOW() WHERE id=$1",
        [artifact.snapshotId],
      );
      await client.query(
        'UPDATE catalogue_index_state SET active_snapshot_id=$1,updated_at=NOW() WHERE id=1',
        [artifact.snapshotId],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    const report = {
      snapshotId: artifact.snapshotId,
      branch: publicationTarget === 'preview' ? 'vercel-preview' : 'production',
      eligibleArticles: artifact.eligibleArticles,
      counts: artifact.counts,
      thresholds: artifact.policy.thresholds,
      uploaded,
      skipped,
      calibratedStoredCards: updates.length,
      liveCheckedMissingTitles: missing.map((card) => card.wikiTitle),
      databaseBytes: Number(
        (await client.query('SELECT pg_database_size(current_database()) AS bytes')).rows[0].bytes,
      ),
    };
    await writeFile(
      path.join(directory, `${publicationTarget}-publication.json`),
      JSON.stringify(report, null, 2) + '\n',
    );
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } finally {
    await client.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Preview publication failed');
  process.exitCode = 1;
});
