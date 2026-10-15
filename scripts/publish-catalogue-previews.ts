/** Transfer public article metadata only; never users, ownership or credentials. */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Client } from 'pg';
import { z } from 'zod';
import { isArticleImage } from '../src/lib/article-images';
import { assertSourceIndexTarget } from '../src/lib/server/source-index-import-guard';

const arg = (name: string) =>
  process.argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3);
const rowSchema = z.object({
  pageId: z.number().int().positive(),
  wikiTitle: z.string().min(1).max(512),
  snippet: z.string().max(4000),
  imageUrl: z.string().url().nullable(),
  isSensitive: z.boolean(),
  artworkChecked: z.literal(true),
  revisionId: z.number().int().positive().nullable(),
});
type Row = z.infer<typeof rowSchema>;
const manifestSchema = z.object({
  version: z.literal(1),
  snapshotId: z.string().regex(/^[a-f0-9]{32}$/),
  count: z.number().int().positive(),
  illustrated: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  file: z.literal('previews.ndjson'),
});
function validate(row: unknown): Row {
  const checked = rowSchema.parse(row);
  if (checked.imageUrl) {
    const url = new URL(checked.imageUrl);
    if (
      url.protocol !== 'https:' ||
      !['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(url.hostname) ||
      !isArticleImage(checked.imageUrl)
    )
      throw new Error('Export contains unsupported artwork');
  }
  return checked;
}
async function main() {
  const mode = z.enum(['export', 'publish']).parse(arg('mode'));
  const target = z.enum(['preview', 'production']).parse(arg('target'));
  const host = arg('expected-host');
  const directory = arg('directory');
  if (!host || !directory) throw new Error('--expected-host and --directory are required');
  if (mode === 'export' && target !== 'preview')
    throw new Error('Export requires isolated Preview');
  const client = new Client({
    connectionString: assertSourceIndexTarget(process.env, host, target),
    connectionTimeoutMillis: 15000,
    query_timeout: 60000,
  });
  await client.connect();
  try {
    const state = await client.query(
      'SELECT branch_key,active_snapshot_id FROM catalogue_index_state WHERE id=1',
    );
    const snapshotId = state.rows[0]?.active_snapshot_id;
    if (
      state.rows[0]?.branch_key !== (target === 'preview' ? 'vercel-preview' : 'production') ||
      !snapshotId
    )
      throw new Error('Database branch/source snapshot differs');
    const file = path.join(directory, 'previews.ndjson');
    if (mode === 'export') {
      await mkdir(directory, { recursive: true });
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const pending = await client.query(
        'SELECT COUNT(*)::int AS n FROM catalogue_article_previews WHERE snapshot_id=$1 AND NOT artwork_checked',
        [snapshotId],
      );
      if (pending.rows[0].n) throw new Error('Finish artwork screening before export');
      const output = await open(file + '.tmp', 'w');
      const hash = createHash('sha256');
      let count = 0,
        illustrated = 0,
        lastId = 0;
      try {
        while (true) {
          const page = await client.query(
            `SELECT page_id AS "pageId",wiki_title AS "wikiTitle",snippet,image_url AS "imageUrl",is_sensitive AS "isSensitive",artwork_checked AS "artworkChecked",revision_id::float8 AS "revisionId" FROM catalogue_article_previews WHERE snapshot_id=$1 AND page_id>$2 ORDER BY page_id LIMIT 500`,
            [snapshotId, lastId],
          );
          if (!page.rowCount) break;
          for (const value of page.rows) {
            const row = validate(value);
            const line = JSON.stringify(row) + '\n';
            hash.update(line);
            await output.write(line);
            count++;
            illustrated += Number(Boolean(row.imageUrl));
            lastId = row.pageId;
          }
        }
      } finally {
        await output.close();
      }
      await client.query('COMMIT');
      if (!count) throw new Error('No public metadata to export');
      await rename(file + '.tmp', file);
      const manifest = {
        version: 1,
        snapshotId,
        count,
        illustrated,
        sha256: hash.digest('hex'),
        file: 'previews.ndjson',
      };
      await writeFile(
        path.join(directory, 'previews.json'),
        JSON.stringify(manifest, null, 2) + '\n',
      );
      process.stdout.write(JSON.stringify({ event: 'exported', ...manifest }) + '\n');
    } else {
      const manifest = manifestSchema.parse(
        JSON.parse(await readFile(path.join(directory, 'previews.json'), 'utf8')),
      );
      if (manifest.snapshotId !== snapshotId) throw new Error('Export source snapshot differs');
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      if (hash.digest('hex') !== manifest.sha256) throw new Error('Metadata checksum differs');
      // Validate the entire artifact before any write, including uniqueness/order and counts.
      let count = 0,
        illustrated = 0,
        previous = 0;
      for await (const line of createInterface({
        input: createReadStream(file),
        crlfDelay: Infinity,
      })) {
        const row = validate(JSON.parse(line));
        if (row.pageId <= previous) throw new Error('Metadata IDs are not unique and ordered');
        previous = row.pageId;
        count++;
        illustrated += Number(Boolean(row.imageUrl));
      }
      if (count !== manifest.count || illustrated !== manifest.illustrated)
        throw new Error('Metadata coverage differs');
      const size = await client.query(
        'SELECT pg_database_size(current_database())::float8 AS bytes',
      );
      if (size.rows[0].bytes + count * 5000 > 850 * 1024 ** 2)
        throw new Error('Insufficient safe database headroom');
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `wikidecks:catalogue-enrichment:${snapshotId}`,
      ]);
      let batch: Row[] = [];
      async function flush() {
        if (!batch.length) return;
        await client.query(
          `INSERT INTO catalogue_article_previews(snapshot_id,page_id,wiki_title,snippet,image_url,is_sensitive,artwork_checked,revision_id)
          SELECT $1,p."pageId",p."wikiTitle",p.snippet,p."imageUrl",p."isSensitive",true,p."revisionId"
          FROM jsonb_to_recordset($2::jsonb) AS p("pageId" int,"wikiTitle" text,snippet text,"imageUrl" text,"isSensitive" boolean,"revisionId" bigint)
          ON CONFLICT(snapshot_id,page_id) DO UPDATE SET snippet=EXCLUDED.snippet,image_url=EXCLUDED.image_url,is_sensitive=EXCLUDED.is_sensitive,artwork_checked=true,revision_id=EXCLUDED.revision_id,updated_at=NOW()`,
          [snapshotId, JSON.stringify(batch)],
        );
        batch = [];
      }
      for await (const line of createInterface({
        input: createReadStream(file),
        crlfDelay: Infinity,
      })) {
        batch.push(validate(JSON.parse(line)));
        if (batch.length === 500) await flush();
      }
      await flush();
      await client.query('COMMIT');
      process.stdout.write(
        JSON.stringify({ event: 'published', target, snapshotId, count, illustrated }) + '\n',
      );
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}
main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.message : 'Publication failed') + '\n');
  process.exitCode = 1;
});
