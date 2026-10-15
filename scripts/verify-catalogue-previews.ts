/** Read-only checks of bulk metadata, including every assigned artwork URL. */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { Client } from 'pg';
import { isArticleImage } from '../src/lib/article-images';
import { assertSourceIndexTarget } from '../src/lib/server/source-index-import-guard';
const arg = (name: string) =>
  process.argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3);
async function main() {
  const target = process.argv.includes('--production') ? 'production' : 'preview';
  const host = arg('expected-host');
  if (!host) throw new Error('An independently verified --expected-host is required');
  const client = new Client({
    connectionString: assertSourceIndexTarget(process.env, host, target),
    connectionTimeoutMillis: 15000,
  });
  await client.connect();
  try {
    const state = await client.query(
      'SELECT branch_key,active_snapshot_id FROM catalogue_index_state WHERE id=1',
    );
    assert.equal(state.rows[0]?.branch_key, target === 'preview' ? 'vercel-preview' : 'production');
    const snapshotId = state.rows[0].active_snapshot_id;
    const rows = await client.query(
      'SELECT page_id,wiki_title,snippet,image_url,artwork_checked,is_sensitive FROM catalogue_article_previews WHERE snapshot_id=$1',
      [snapshotId],
    );
    assert.equal(new Set(rows.rows.map((row) => row.page_id)).size, rows.rowCount);
    for (const row of rows.rows) {
      assert(row.wiki_title && row.artwork_checked);
      assert.equal(typeof row.snippet, 'string');
      if (row.image_url) {
        const url = new URL(row.image_url);
        assert.equal(url.protocol, 'https:');
        assert(['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(url.hostname));
        assert(isArticleImage(row.image_url));
      }
    }
    const expected = arg('expected-count');
    if (expected) assert.equal(rows.rowCount, Number(expected));
    const database = await client.query(
      `SELECT pg_database_size(current_database())::float8 AS bytes,(SELECT COUNT(*)::int FROM cards) AS cards,pg_total_relation_size('catalogue_article_previews')::float8 AS metadata_bytes`,
    );
    const result = {
      target,
      snapshotId,
      count: rows.rowCount,
      illustrated: rows.rows.filter((row) => row.image_url).length,
      summarized: rows.rows.filter((row) => row.snippet).length,
      sensitive: rows.rows.filter((row) => row.is_sensitive).length,
      ...database.rows[0],
    };
    await writeFile(
      `.cache/catalogue-index/${target}-metadata-verification.json`,
      JSON.stringify(result, null, 2) + '\n',
    );
    process.stdout.write(JSON.stringify(result) + '\n');
  } finally {
    await client.end();
  }
}
main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.message : 'Verification failed') + '\n');
  process.exitCode = 1;
});
