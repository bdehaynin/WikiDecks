/** Durable, bounded launch-batch runner. No random-title sampling or model/API keys. */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { Client } from 'pg';
import { z } from 'zod';
import { RARITY_TIERS } from '../src/lib/scoring';
import { assertSourceIndexTarget } from '../src/lib/server/source-index-import-guard';
import { hasCatalogueStorageHeadroom } from '../src/lib/server/catalogue-storage';
import {
  createWikimediaBatchClient,
  WikimediaBatchError,
  type EnrichmentCandidate,
} from '../src/lib/server/catalogue-enrichment';

const arg = (name: string) =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const report = (event: unknown) => process.stdout.write(JSON.stringify(event) + '\n');
const manifestSchema = z.object({
  version: z.literal(1),
  snapshotId: z.string().regex(/^[a-f0-9]{32}$/),
  target: z.number().int().positive().max(100000),
  sha256: z.string().length(64),
  file: z.string().regex(/^enrichment-\d+\.ndjson$/),
});
const candidateSchema = z.object({
  pageId: z.number().int().positive(),
  wikiTitle: z.string().min(1).max(512),
  rarity: z.enum(RARITY_TIERS),
  views: z.number().int().nonnegative(),
  articleBytes: z.number().int().min(500),
});

async function main() {
  const target = z.enum(['preview', 'production']).parse(arg('target') ?? 'preview');
  const file = arg('manifest');
  const host = arg('expected-host');
  if (!file || !host)
    throw new Error('--manifest and independently verified --expected-host are required');
  const connectionString = assertSourceIndexTarget(process.env, host, target);
  const manifest = manifestSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  const input = path.join(path.dirname(file), manifest.file);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(input)) hash.update(chunk);
  if (hash.digest('hex') !== manifest.sha256) throw new Error('Candidate file checksum mismatch');
  const checkpointPath = path.resolve(
    '.cache/catalogue-enrichment',
    `${target}-${manifest.sha256.slice(0, 16)}.json`,
  );
  await mkdir(path.dirname(checkpointPath), { recursive: true });
  let state = {
    snapshotId: manifest.snapshotId,
    sha256: manifest.sha256,
    host,
    target,
    nextLine: 0,
    inserted: 0,
    skipped: 0,
    unavailable: 0,
    artworkPending: 0,
    retryAt: 0,
    updatedAt: '',
  };
  try {
    const previous = JSON.parse(await readFile(checkpointPath, 'utf8'));
    if (
      previous.host !== host ||
      previous.sha256 !== manifest.sha256 ||
      previous.snapshotId !== manifest.snapshotId ||
      previous.target !== target
    )
      throw new Error('Checkpoint target differs');
    state = { ...state, ...previous };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  async function checkpoint() {
    state.updatedAt = new Date().toISOString();
    const temporary = checkpointPath + '.tmp';
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n');
    await rename(temporary, checkpointPath);
  }
  if (process.argv.includes('--retry-artwork')) {
    state.nextLine = 0;
    state.skipped = 0;
    state.unavailable = 0;
    state.artworkPending = 0;
  }
  const maximumMinutes = Number(arg('minutes') ?? '60');
  if (!Number.isFinite(maximumMinutes) || maximumMinutes < 1 || maximumMinutes > 1440)
    throw new Error('--minutes must be 1..1440');
  const requestGap = Number(arg('request-gap-ms') ?? '1000');
  if (!Number.isFinite(requestGap) || requestGap < 500 || requestGap > 60000)
    throw new Error('--request-gap-ms must be 500..60000');
  const client = new Client({
    connectionString,
    application_name: `wikidecks-${target}-catalogue-enrichment`,
    connectionTimeoutMillis: 15000,
    query_timeout: 60000,
  });
  await client.connect();
  const started = Date.now();
  let insertedThisRun = 0;
  const wikipedia = createWikimediaBatchClient({
    minDelayMs: requestGap,
    onRetry: (event) => report({ event: 'backoff', ...event }),
  });
  try {
    const lock = await client.query(
      'SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked',
      [`wikidecks:catalogue-enrichment:${manifest.snapshotId}`],
    );
    if (!lock.rows[0]?.locked)
      throw new Error('An enrichment job is already running for this database snapshot.');
    const branch = await client.query(
      'SELECT branch_key,active_snapshot_id FROM catalogue_index_state WHERE id=1',
    );
    if (
      branch.rows[0]?.branch_key !== (target === 'preview' ? 'vercel-preview' : 'production') ||
      branch.rows[0]?.active_snapshot_id !== manifest.snapshotId
    )
      throw new Error('Database branch/source snapshot differs');
    if (state.retryAt > Date.now()) {
      report({ event: 'waiting-for-upstream', retryAt: new Date(state.retryAt).toISOString() });
      await new Promise((resolve) => setTimeout(resolve, state.retryAt - Date.now()));
    }
    let pending: EnrichmentCandidate[] = [];
    let lineNumber = 0;
    async function flush() {
      if (!pending.length) return;
      const known = await client.query(
        'SELECT page_id FROM catalogue_article_previews WHERE snapshot_id=$1 AND page_id=ANY($2::int[]) AND artwork_checked=true',
        [manifest.snapshotId, pending.map((row) => row.pageId)],
      );
      const stored = new Set(known.rows.map((row) => row.page_id));
      const fresh = pending.filter((row) => !stored.has(row.pageId));
      const size = await client.query(
        'SELECT SUM(pg_database_size(oid))::float8 AS bytes FROM pg_database WHERE NOT datistemplate',
      );
      if (!hasCatalogueStorageHeadroom(Number(size.rows[0]?.bytes), fresh.length))
        throw new Error('Catalog enrichment paused at the storage ceiling; checkpoint preserved.');
      const result = await wikipedia.enrich(fresh);
      // Upsert and local checkpoint form an at-least-once protocol: a crash between
      // them replays the batch, but unique source IDs prevent duplicate previews.
      let inserted = 0;
      if (result.previews.length) {
        const outcome = await client.query(
          `INSERT INTO catalogue_article_previews(snapshot_id,page_id,wiki_title,snippet,image_url,is_sensitive,artwork_checked,revision_id)
          SELECT $1,p."pageId",p."wikiTitle",p.snippet,p."imageUrl",p."isSensitive",p."artworkChecked",p."revisionId"
          FROM jsonb_to_recordset($2::jsonb) AS p("pageId" int,"wikiTitle" text,snippet text,"imageUrl" text,"isSensitive" boolean,"artworkChecked" boolean,"revisionId" bigint)
          ON CONFLICT(snapshot_id,page_id) DO UPDATE SET snippet=EXCLUDED.snippet,image_url=EXCLUDED.image_url,is_sensitive=EXCLUDED.is_sensitive,artwork_checked=EXCLUDED.artwork_checked,revision_id=EXCLUDED.revision_id,updated_at=NOW()
          RETURNING (xmax=0) AS inserted`,
          [manifest.snapshotId, JSON.stringify(result.previews)],
        );
        inserted = outcome.rows.filter((row) => row.inserted).length;
      }
      state.inserted += inserted;
      insertedThisRun += inserted;
      state.skipped += known.rowCount ?? 0;
      state.unavailable += result.unavailable;
      state.artworkPending += result.artworkPending;
      state.nextLine = lineNumber;
      state.retryAt = 0;
      await checkpoint();
      pending = [];
      report({
        event: 'progress',
        target,
        processed: state.nextLine,
        total: manifest.target,
        newRows: insertedThisRun,
        jobNewRows: state.inserted,
        skipped: state.skipped,
        unavailable: state.unavailable,
        artworkPending: state.artworkPending,
        elapsedSeconds: Math.round((Date.now() - started) / 1000),
      });
    }
    for await (const line of createInterface({
      input: createReadStream(input),
      crlfDelay: Infinity,
    })) {
      lineNumber += 1;
      if (lineNumber <= state.nextLine) continue;
      pending.push(candidateSchema.parse(JSON.parse(line)));
      if (pending.length === 20) {
        await flush();
        if (Date.now() - started >= maximumMinutes * 60000) {
          report({ event: 'paused-at-budget', nextLine: state.nextLine });
          return;
        }
      }
    }
    await flush();
    if (lineNumber !== manifest.target) throw new Error('Candidate file population differs');
    const totals = await client.query(
      'SELECT COUNT(*)::int AS previews,COUNT(image_url)::int AS illustrated FROM catalogue_article_previews WHERE snapshot_id=$1',
      [manifest.snapshotId],
    );
    report({
      event: 'complete',
      target,
      processed: state.nextLine,
      total: manifest.target,
      newRows: insertedThisRun,
      jobNewRows: state.inserted,
      unavailable: state.unavailable,
      ...totals.rows[0],
      elapsedSeconds: Math.round((Date.now() - started) / 1000),
    });
  } catch (error) {
    if (error instanceof WikimediaBatchError && error.retryAt) {
      state.retryAt = error.retryAt;
      await checkpoint();
    }
    throw error;
  } finally {
    await client.end();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Catalog enrichment failed');
  process.exitCode = 1;
});
