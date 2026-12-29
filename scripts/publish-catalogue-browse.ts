/** Publish immutable browse pages in resumable batches. Credentials are never printed. */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { Client } from 'pg';
import { z } from 'zod';
import { RARITY_TIERS } from '../src/lib/scoring';
import { assertSourceIndexTarget } from '../src/lib/server/source-index-import-guard';
import { decodeBrowseChunk, type BrowseChunk } from '../src/lib/server/catalogue-browse-chunks';

const argument = (name: string) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const manifestSchema = z.object({
  version: z.literal(1),
  snapshotId: z.string().regex(/^[a-f0-9]{32}$/),
  eligibleArticles: z.number().int().positive(),
  sha256: z.string().length(64),
  compressedBytes: z.number().int().positive(),
  counts: z.record(
    z.string(),
    z.object({ articles: z.number().int().positive(), chunks: z.number().int().positive() }),
  ),
});
const chunkSchema = z.object({
  snapshotId: z.string(),
  sort: z.enum(['name', 'atk']),
  rarity: z.enum(RARITY_TIERS),
  chunkIndex: z.number().int().nonnegative(),
  cardCount: z.number().int().min(1).max(1024),
  firstKey: z.string(),
  lastKey: z.string(),
  rawBytes: z.number().int().positive().max(2097152),
  sha256: z.string().length(64),
  payload: z.string(),
});

async function main() {
  const target = z.enum(['preview', 'production']).parse(argument('target') ?? 'preview');
  const directory = argument('directory');
  const host = argument('expected-host');
  if (!directory || !host)
    throw new Error('--directory and independently verified --expected-host are required');
  const connectionString = assertSourceIndexTarget(process.env, host, target);
  const artifact = manifestSchema.parse(
    JSON.parse(await readFile(path.join(directory, 'browse.json'), 'utf8')),
  );
  const digest = createHash('sha256');
  for await (const buffer of createReadStream(path.join(directory, 'browse.ndjson')))
    digest.update(buffer);
  if (digest.digest('hex') !== artifact.sha256) throw new Error('Browse export checksum differs');
  const client = new Client({
    connectionString,
    application_name: `wikidecks-${target}-browse`,
    connectionTimeoutMillis: 15000,
    query_timeout: 60000,
  });
  await client.connect();
  try {
    const state = await client.query(
      'SELECT branch_key,active_snapshot_id FROM catalogue_index_state WHERE id=1',
    );
    if (
      state.rows[0]?.branch_key !== (target === 'preview' ? 'vercel-preview' : 'production') ||
      state.rows[0]?.active_snapshot_id !== artifact.snapshotId
    )
      throw new Error('Database source snapshot/branch differs');
    const existing = await client.query(
      'SELECT content_sha256,status FROM catalogue_browse_snapshots WHERE snapshot_id=$1',
      [artifact.snapshotId],
    );
    const knownRows = await client.query(
      'SELECT sort,rarity,chunk_index,sha256 FROM catalogue_browse_chunks WHERE snapshot_id=$1',
      [artifact.snapshotId],
    );
    const known = new Map(
      knownRows.rows.map((row) => [`${row.sort}:${row.rarity}:${row.chunk_index}`, row.sha256]),
    );
    if (existing.rowCount && existing.rows[0].content_sha256 !== artifact.sha256) {
      if (existing.rows[0].status !== 'building' || known.size)
        throw new Error('Immutable browse snapshot differs');
      // A rejected first chunk left an empty, unpublished manifest. It is safe to restart it.
      await client.query(
        "UPDATE catalogue_browse_snapshots SET content_sha256=$2 WHERE snapshot_id=$1 AND status='building'",
        [artifact.snapshotId, artifact.sha256],
      );
    }
    const size = await client.query('SELECT pg_database_size(current_database())::float8 AS bytes');
    if (!known.size && size.rows[0].bytes + artifact.compressedBytes * 1.5 > 850 * 1024 ** 2)
      throw new Error('Insufficient safe database headroom for browse pages');
    await client.query(
      `INSERT INTO catalogue_browse_snapshots(snapshot_id,status,content_sha256,article_count) VALUES ($1,'building',$2,$3) ON CONFLICT DO NOTHING`,
      [artifact.snapshotId, artifact.sha256, artifact.eligibleArticles],
    );
    let batch: BrowseChunk[] = [];
    let uploaded = 0;
    const totals: Record<string, { articles: number; chunks: number; last: string }> = {};
    async function flush() {
      if (!batch.length) return;
      const parameters: unknown[] = [];
      const tuples = batch.map((chunk) => {
        const start = parameters.length;
        parameters.push(
          chunk.snapshot_id,
          chunk.sort,
          chunk.rarity,
          chunk.chunk_index,
          chunk.card_count,
          chunk.first_key,
          chunk.last_key,
          chunk.raw_bytes,
          chunk.sha256,
          chunk.payload,
        );
        return `(${Array.from({ length: 10 }, (_, n) => `$${start + n + 1}`).join(',')})`;
      });
      await client.query(
        `INSERT INTO catalogue_browse_chunks(snapshot_id,sort,rarity,chunk_index,card_count,first_key,last_key,raw_bytes,sha256,payload) VALUES ${tuples.join(',')}`,
        parameters,
      );
      uploaded += batch.length;
      batch = [];
      if (uploaded % 500 === 0) process.stdout.write(JSON.stringify({ uploaded }) + '\n');
    }
    for await (const line of createInterface({
      input: createReadStream(path.join(directory, 'browse.ndjson')),
      crlfDelay: Infinity,
    })) {
      const value = chunkSchema.parse(JSON.parse(line));
      if (value.snapshotId !== artifact.snapshotId) throw new Error('Mixed browse snapshots');
      const group = `${value.sort}:${value.rarity}`;
      const total = (totals[group] ??= { articles: 0, chunks: 0, last: '' });
      if (value.chunkIndex !== total.chunks || (total.last && value.firstKey <= total.last))
        throw new Error('Invalid browse chunk continuity');
      total.articles += value.cardCount;
      total.chunks += 1;
      total.last = value.lastKey;
      const chunk: BrowseChunk = {
        snapshot_id: value.snapshotId,
        sort: value.sort,
        rarity: value.rarity,
        chunk_index: value.chunkIndex,
        card_count: value.cardCount,
        first_key: value.firstKey,
        last_key: value.lastKey,
        raw_bytes: value.rawBytes,
        sha256: value.sha256,
        payload: Buffer.from(value.payload, 'base64'),
      };
      decodeBrowseChunk(chunk);
      const previous = known.get(`${group}:${value.chunkIndex}`);
      if (previous && previous !== value.sha256) throw new Error('Existing browse chunk differs');
      if (!previous) batch.push(chunk);
      if (batch.length >= 50) await flush();
    }
    await flush();
    const stored = await client.query(
      'SELECT sort,rarity,SUM(card_count)::int AS articles,COUNT(*)::int AS chunks FROM catalogue_browse_chunks WHERE snapshot_id=$1 GROUP BY sort,rarity',
      [artifact.snapshotId],
    );
    if (stored.rowCount !== 12) throw new Error('Incomplete browse groups');
    for (const row of stored.rows) {
      const expected = artifact.counts[`${row.sort}:${row.rarity}`];
      const source = totals[`${row.sort}:${row.rarity}`];
      if (
        !expected ||
        !source ||
        row.articles !== expected.articles ||
        row.chunks !== expected.chunks ||
        source.articles !== expected.articles ||
        source.chunks !== expected.chunks
      )
        throw new Error('Browse coverage differs');
    }
    await client.query(
      `UPDATE catalogue_browse_snapshots SET status='ready' WHERE snapshot_id=$1`,
      [artifact.snapshotId],
    );
    const report = {
      target,
      snapshotId: artifact.snapshotId,
      articles: artifact.eligibleArticles,
      uploaded,
      skipped: known.size,
      verifiedAt: new Date().toISOString(),
    };
    await writeFile(
      path.join(directory, `${target}-browse-publication.json`),
      JSON.stringify(report, null, 2) + '\n',
    );
    process.stdout.write(JSON.stringify(report) + '\n');
  } finally {
    await client.end();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Browse publication failed');
  process.exitCode = 1;
});
