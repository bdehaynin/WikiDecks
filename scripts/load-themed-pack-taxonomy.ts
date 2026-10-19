import 'dotenv/config';

import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Pool } from 'pg';

const BATCH_SIZE = 1_000;
const THEME_CHUNK_SIZE = 8_192;

function option(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : fallback;
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const file = option('--file', '.cache/themed-pack-taxonomy-v4-compact.tsv.gz');
const articleFile = option('--article-file', '.cache/themed-pack-taxonomy-v4-articles.tsv.gz');
const version = option('--version', 'v4');
const auditFile = process.argv.includes('--audit-file') ? option('--audit-file') : null;
const taxonomyVersion = /^v(\d+)$/i.exec(version)?.[1];
if (Number(taxonomyVersion ?? 0) >= 4 && !auditFile)
  throw new Error(`${version} requires --audit-file from the verified builder output.`);
const backfillExistingCards = process.argv.includes('--backfill-existing-cards');
const replaceActiveVersion = process.argv.includes('--replace-active-version')
  ? option('--replace-active-version')
  : null;
if (replaceActiveVersion === version) {
  throw new Error('--replace-active-version must differ from --version.');
}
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
  const audit: { snapshotId: string; counts: Record<string, number> } | null = auditFile
    ? JSON.parse(await readFile(auditFile, 'utf8'))
    : null;
  if (auditFile) {
    const rawAudit = JSON.parse(await readFile(auditFile, 'utf8')) as Record<string, unknown>;
    for (const [field, path] of Object.entries({
      rootsSha256: 'src/data/themed-pack-roots.en.json',
      categoryRulesSha256: 'src/data/themed-pack-category-rules.en.json',
      assignmentRulesSha256: 'scripts/themed_pack_rules.py',
      builderSha256: 'scripts/build-themed-pack-category-map.py',
    })) {
      // Windows builders may execute CRLF files before Git normalizes to LF.
      const source = (await readFile(path, 'utf8')).replace(/\r\n/g, '\n');
      const hashes = [source, source.replace(/\n/g, '\r\n')].map((text) =>
        createHash('sha256').update(text).digest('hex'),
      );
      if (!hashes.includes(String(rawAudit[field])))
        throw new Error(`Audit differs from current ${path}. Regenerate before loading.`);
    }
  }
  const client = await pool.connect();
  let transactionOpen = false;
  let batch: Array<{ categoryKey: string; distance: number; packSlugs: string[] }> = [];
  let articleChunkBatch: Array<{
    packSlug: string;
    rarity: string;
    chunkIndex: number;
    sourceRanks: number[];
  }> = [];
  let rows = 0;
  let articleRows = 0;
  let sawHeader = false;
  let sawArticleHeader = false;
  let sawSnapshot = false;

  if (replaceActiveVersion) {
    let replacementTransactionOpen = false;
    try {
      await client.query('BEGIN');
      replacementTransactionOpen = true;
      const state = await client.query<{ active_version: string | null }>(
        'SELECT "activeVersion" AS active_version FROM themed_pack_taxonomy_state WHERE id = 1 FOR UPDATE',
      );
      const activeVersion = state.rows[0]?.active_version ?? null;
      const tableCounts = await client.query<{
        category_rows: string;
        article_rows: string;
        chunk_rows: string;
        count_rows: string;
      }>(`SELECT
        (SELECT count(*) FROM themed_pack_category_lookup) AS category_rows,
        (SELECT count(*) FROM themed_pack_source_articles) AS article_rows,
        (SELECT count(*) FROM themed_pack_source_chunks) AS chunk_rows,
        (SELECT count(*) FROM themed_pack_source_counts) AS count_rows`);
      const hasRows = Object.values(tableCounts.rows[0] ?? {}).some((count) => Number(count) > 0);
      if (activeVersion !== replaceActiveVersion && !(activeVersion === null && !hasRows)) {
        throw new Error(
          `Refusing replacement: expected active taxonomy ${replaceActiveVersion} or an empty recovery target, ` +
            `found ${activeVersion ?? 'none'}.`,
        );
      }
      const versions = await client.query<{ version: string }>(
        `SELECT "version" AS version FROM themed_pack_category_lookup
         UNION SELECT version FROM themed_pack_source_articles
         UNION SELECT version FROM themed_pack_source_chunks
         UNION SELECT version FROM themed_pack_source_counts`,
      );
      const unexpectedVersions = versions.rows
        .map((row) => row.version)
        .filter((foundVersion) => foundVersion !== replaceActiveVersion);
      if (unexpectedVersions.length > 0) {
        throw new Error(
          `Refusing replacement: found additional taxonomy versions ${[...new Set(unexpectedVersions)].join(', ')}.`,
        );
      }
      if (activeVersion === replaceActiveVersion || (activeVersion === null && !hasRows)) {
        await client.query(
          'TRUNCATE TABLE themed_pack_source_articles, themed_pack_source_chunks, themed_pack_source_counts, themed_pack_category_lookup',
        );
        if (activeVersion !== null) {
          await client.query(
            'UPDATE themed_pack_taxonomy_state SET "activeVersion" = NULL WHERE id = 1',
          );
        }
      }
      await client.query('COMMIT');
      replacementTransactionOpen = false;
      console.warn(
        activeVersion === replaceActiveVersion
          ? `Replaced active taxonomy ${replaceActiveVersion}; importing ${version} into the cleared target.`
          : `Resuming ${version} import into the already empty target.`,
      );
    } catch (error) {
      if (replacementTransactionOpen) await client.query('ROLLBACK');
      throw error;
    }
  }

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
    if (rows % 100_000 === 0) console.log(`Loaded ${rows.toLocaleString()} categories`);
  }

  async function flushArticleChunkBatch(snapshotId: string) {
    if (articleChunkBatch.length === 0) return;
    const values: unknown[] = [];
    const tuples = articleChunkBatch.map((row, index) => {
      const base = index * 6;
      values.push(version, snapshotId, row.packSlug, row.rarity, row.chunkIndex, row.sourceRanks);
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}::"Rarity", $${base + 5}, $${base + 6}::INTEGER[])`;
    });
    await client.query(
      `INSERT INTO themed_pack_source_chunks (version, "snapshotId", "packSlug", rarity, "chunkIndex", "sourceRanks") VALUES ${tuples.join(',')} ` +
        `ON CONFLICT (version, "snapshotId", "packSlug", rarity, "chunkIndex") DO UPDATE SET "sourceRanks" = EXCLUDED."sourceRanks"`,
      values,
    );
    articleChunkBatch = [];
  }

  try {
    console.log(`Connecting to ${targetUrl.hostname}/${targetUrl.pathname.replace(/^\//, '')}`);
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('wikidecks-themed-pack-taxonomy-import'))",
    );
    const sourceRows = await client.query<{ snapshot_id: string }>(
      'SELECT active_snapshot_id AS snapshot_id FROM catalogue_index_state WHERE id = 1',
    );
    const snapshotId = sourceRows.rows[0]?.snapshot_id;
    if (!snapshotId) throw new Error('This database branch has no active source-index snapshot.');
    if (audit && audit.snapshotId !== snapshotId)
      throw new Error('Audit belongs to a different source snapshot.');
    await client.query(
      'DELETE FROM themed_pack_source_articles WHERE version = $1 AND "snapshotId" = $2',
      [version, snapshotId],
    );
    await client.query(
      'DELETE FROM themed_pack_source_chunks WHERE version = $1 AND "snapshotId" = $2',
      [version, snapshotId],
    );
    await client.query(
      'DELETE FROM themed_pack_source_counts WHERE version = $1 AND "snapshotId" = $2',
      [version, snapshotId],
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

    const articleInput = createInterface({
      input: createReadStream(articleFile).pipe(createGunzip()),
      crlfDelay: Infinity,
    });
    const nextThemeRanks = new Map<string, number>();
    let currentRankKey: string | null = null;
    let currentPackSlug = '';
    let currentRarity = '';
    let currentChunkIndex = 0;
    let currentSourceRanks: number[] = [];
    async function flushCurrentArticleChunk() {
      if (currentSourceRanks.length === 0) return;
      articleChunkBatch.push({
        packSlug: currentPackSlug,
        rarity: currentRarity,
        chunkIndex: currentChunkIndex,
        sourceRanks: currentSourceRanks,
      });
      currentSourceRanks = [];
      currentChunkIndex += 1;
      if (articleChunkBatch.length >= 100) await flushArticleChunkBatch(snapshotId!);
    }
    for await (const line of articleInput) {
      if (!sawSnapshot) {
        if (line !== `snapshot_id\t${snapshotId}`) {
          throw new Error(`Themed source ranks do not match active source snapshot ${snapshotId}.`);
        }
        sawSnapshot = true;
        continue;
      }
      if (!sawArticleHeader) {
        if (line !== 'pack_slug\trarity\ttheme_rank\tsource_rank') {
          throw new Error(`Unexpected article-index header: ${line}`);
        }
        sawArticleHeader = true;
        continue;
      }
      const [packSlug, rarity, themeRankText, sourceRankText, extra] = line.split('\t');
      const themeRank = Number(themeRankText);
      const sourceRank = Number(sourceRankText);
      if (
        !packSlug ||
        !['COMMON', 'PC', 'RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'].includes(rarity ?? '') ||
        !Number.isSafeInteger(themeRank) ||
        themeRank < 0 ||
        !Number.isSafeInteger(sourceRank) ||
        sourceRank < 0 ||
        extra !== undefined
      ) {
        throw new Error(`Malformed article-index row near row ${articleRows + 2}`);
      }
      const rankKey = `${packSlug}:${rarity}`;
      const expectedRank = nextThemeRanks.get(rankKey) ?? 0;
      if (themeRank !== expectedRank) {
        throw new Error(
          `Non-dense theme rank for ${rankKey}: expected ${expectedRank}, found ${themeRank}`,
        );
      }
      nextThemeRanks.set(rankKey, expectedRank + 1);
      if (currentRankKey !== null && currentRankKey !== rankKey) {
        await flushCurrentArticleChunk();
        currentChunkIndex = 0;
      }
      currentRankKey = rankKey;
      currentPackSlug = packSlug;
      currentRarity = rarity!;
      currentSourceRanks.push(sourceRank);
      articleRows += 1;
      if (currentSourceRanks.length === THEME_CHUNK_SIZE) {
        await flushCurrentArticleChunk();
        console.log(`Loaded ${articleRows.toLocaleString()} themed source ranks`);
      }
    }
    if (!sawSnapshot || !sawArticleHeader || articleRows === 0) {
      throw new Error('Article-index file is empty.');
    }
    await flushCurrentArticleChunk();
    await flushArticleChunkBatch(snapshotId);
    const countRows = [...nextThemeRanks.entries()].map(([key, articleCount]) => {
      const [packSlug, rarity] = key.split(':');
      return { packSlug: packSlug!, rarity: rarity!, articleCount };
    });
    if (audit) {
      const totals: Record<string, number> = {};
      for (const row of countRows)
        totals[row.packSlug] = (totals[row.packSlug] ?? 0) + row.articleCount;
      if (
        Object.keys(totals).length !== Object.keys(audit.counts).length ||
        Object.entries(audit.counts).some(([slug, count]) => totals[slug] !== count)
      ) {
        throw new Error('Imported source rank counts differ from the verified taxonomy audit.');
      }
    }
    const countValues: unknown[] = [];
    const countTuples = countRows.map((row, index) => {
      const base = index * 5;
      countValues.push(version, snapshotId, row.packSlug, row.rarity, row.articleCount);
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}::"Rarity", $${base + 5})`;
    });
    await client.query(
      `INSERT INTO themed_pack_source_counts (version, "snapshotId", "packSlug", rarity, "articleCount") VALUES ${countTuples.join(',')}`,
      countValues,
    );

    await client.query(
      `INSERT INTO themed_pack_taxonomy_state ("id", "activeVersion") VALUES (1, $1) ` +
        `ON CONFLICT ("id") DO UPDATE SET "activeVersion" = EXCLUDED."activeVersion"`,
      [version],
    );
    let backfillCount: number | null = null;
    if (backfillExistingCards) {
      console.log(`Activating ${version}; recomputing themed memberships for existing cards…`);
      const backfill = await client.query('UPDATE "cards" SET "categories" = "categories"');
      backfillCount = backfill.rowCount;
    } else {
      console.log(`Activating ${version}; skipping existing-card membership refresh.`);
    }
    await client.query('COMMIT');
    transactionOpen = false;
    console.log(
      `Loaded ${rows.toLocaleString()} category rows and ${articleRows.toLocaleString()} themed source ranks for ${version}/${snapshotId}; ` +
        (backfillCount === null
          ? 'existing cards will refresh as they are next created or updated.'
          : `updated ${backfillCount?.toLocaleString() ?? 'unknown'} cards.`),
    );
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
