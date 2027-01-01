import 'dotenv/config';

import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Pool } from 'pg';

import { backfillThemedMemberships } from '../src/lib/server/themed-membership-backfill';

/** Progress output; the lint rule keeps `console.log` out of app code. */
const log = (message: string) => process.stdout.write(`${message}\n`);

const BATCH_SIZE = 1_000;

function option(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : fallback;
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const file = option('--file', '.cache/themed-pack-taxonomy-v1-compact.tsv.gz');
const version = option('--version', 'v1');
const hostIndex = process.argv.indexOf('--host');
const endpointHost = hostIndex >= 0 ? process.argv[hostIndex + 1] : undefined;
if (!endpointHost) throw new Error('--host is required so the import target is explicit.');
const configuredDatabaseUrl = process.env['DATABASE_URL'];
if (!configuredDatabaseUrl) throw new Error('DATABASE_URL is required.');
const targetUrl = new URL(configuredDatabaseUrl);
targetUrl.hostname = endpointHost;
const databaseUrl = targetUrl.toString();

const pool = new Pool({ connectionString: databaseUrl, max: 1 });

async function main() {
  const client = await pool.connect();
  let transactionOpen = false;
  let batch: Array<{ categoryKey: string; distance: number; packSlugs: string[] }> = [];
  let rows = 0;
  let sawHeader = false;

  async function flushBatch() {
    if (batch.length === 0) return;
    const unique = new Map<
      string,
      { categoryKey: string; distance: number; packSlugs: string[] }
    >();
    for (const row of batch) {
      const previous = unique.get(row.categoryKey);
      if (!previous || row.distance < previous.distance) {
        unique.set(row.categoryKey, row);
      } else if (row.distance === previous.distance) {
        unique.set(row.categoryKey, {
          ...previous,
          packSlugs: [...new Set([...previous.packSlugs, ...row.packSlugs])].sort(),
        });
      }
    }
    const uniqueRows = [...unique.values()];
    const values: unknown[] = [];
    const tuples = uniqueRows.map((row, index) => {
      const base = index * 4;
      values.push(version, row.categoryKey, row.distance, row.packSlugs);
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}::text[])`;
    });
    await client.query(
      `INSERT INTO themed_pack_category_lookup ("version", "categoryKey", "distance", "packSlugs") VALUES ${tuples.join(',')} ` +
        `ON CONFLICT ("version", "categoryKey") DO UPDATE SET ` +
        `"packSlugs" = CASE ` +
        `WHEN EXCLUDED."distance" < themed_pack_category_lookup."distance" THEN EXCLUDED."packSlugs" ` +
        `WHEN EXCLUDED."distance" > themed_pack_category_lookup."distance" THEN themed_pack_category_lookup."packSlugs" ` +
        `ELSE ARRAY(SELECT DISTINCT unnest(themed_pack_category_lookup."packSlugs" || EXCLUDED."packSlugs") ORDER BY 1) END, ` +
        `"distance" = LEAST(themed_pack_category_lookup."distance", EXCLUDED."distance")`,
      values,
    );
    rows += uniqueRows.length;
    batch = [];
    if (rows % 100_000 === 0) log(`Loaded ${rows.toLocaleString()} categories`);
  }

  try {
    log(`Connecting to ${targetUrl.hostname}/${targetUrl.pathname.replace(/^\//, '')}`);
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('wikidecks-themed-pack-taxonomy-import'))",
    );
    const input = createInterface({
      input: createReadStream(file).pipe(createGunzip()),
      crlfDelay: Infinity,
    });
    for await (const line of input) {
      if (!sawHeader) {
        if (line !== 'category_key\tdistance\tpack_slugs') {
          throw new Error(`Unexpected taxonomy header: ${line}`);
        }
        sawHeader = true;
        continue;
      }
      const [categoryKey, distanceText, packSlugsText, extra] = line.split('\t');
      if (!categoryKey || !distanceText || !packSlugsText || extra !== undefined) {
        throw new Error(`Malformed taxonomy row near input row ${rows + batch.length + 2}`);
      }
      const distance = Number(distanceText);
      const packSlugs = packSlugsText.split('|').filter(Boolean);
      if (!Number.isSafeInteger(distance) || distance < 0 || packSlugs.length === 0) {
        throw new Error(`Invalid taxonomy row for category ${categoryKey}`);
      }
      batch.push({ categoryKey, distance, packSlugs });
      if (batch.length >= BATCH_SIZE) await flushBatch();
    }
    if (!sawHeader) throw new Error('Taxonomy file is empty.');
    await flushBatch();
    if (rows === 0) throw new Error('Taxonomy file contains no category rows.');

    await client.query(
      `INSERT INTO themed_pack_taxonomy_state ("id", "activeVersion") VALUES (1, $1) ` +
        `ON CONFLICT ("id") DO UPDATE SET "activeVersion" = EXCLUDED."activeVersion"`,
      [version],
    );
    log(`Activating ${version}…`);
    await client.query('COMMIT');
    transactionOpen = false;
    log(`Loaded ${rows.toLocaleString()} category rows for ${version}.`);
    // New and refreshed cards pick up the new version from the trigger at
    // once; existing cards are recomputed in small batches after the swap
    // rather than in one table-wide UPDATE, which left a dead copy of every
    // card on disk. Rerun scripts/backfill-themed-memberships.ts if this stops.
    const backfill = await backfillThemedMemberships(client, version, {
      onProgress: (rewritten) => {
        if (rewritten % 50_000 < 2_000) log(`${rewritten.toLocaleString()} cards recomputed…`);
      },
    });
    log(`Recomputed themed memberships for ${backfill.toLocaleString()} cards.`);
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
