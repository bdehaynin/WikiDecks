import { Client } from 'pg';
import { RARITY_TIERS } from '@/lib/scoring';
import { decodeBrowseChunk, type BrowseChunk } from './catalogue-browse';
import { getActiveSourceIndex } from './catalogue-source-index';
import { assertSourceIndexTarget } from './source-index-import-guard';
import {
  createWikimediaBatchClient,
  WikimediaBatchBudgetError,
  WikimediaBatchError,
  type ArticlePreview,
  type EnrichmentCandidate,
} from './catalogue-enrichment';
import { hasCatalogueStorageHeadroom } from './catalogue-storage';

export const DAILY_ENRICHMENT_LIMIT = 1000;
const tiers = [...RARITY_TIERS].reverse();
interface Progress {
  tier_position: number;
  cursor_key: string | null;
  daily_attempted: number;
  retry_at: Date | null;
}
type Status =
  | 'disabled'
  | 'not-ready'
  | 'busy'
  | 'budget'
  | 'daily-limit'
  | 'backoff'
  | 'storage-paused'
  | 'complete';
export interface EnrichmentTickResult {
  status: Status;
  newRows: number;
  attempted: number;
  unavailable: number;
  databaseBytes: number | null;
  retryAt?: string;
}

/** One bounded, serial tick. The direct session lock is shared with the manual runner. */
export async function runScheduledCatalogueEnrichment(
  options: {
    budgetMs?: number;
    maxArticles?: number;
    wikipedia?: Pick<ReturnType<typeof createWikimediaBatchClient>, 'enrich'>;
    client?: Client;
  } = {},
): Promise<EnrichmentTickResult> {
  const result: EnrichmentTickResult = {
    status: 'not-ready',
    newRows: 0,
    attempted: 0,
    unavailable: 0,
    databaseBytes: null,
  };
  if (process.env.CATALOGUE_ENRICHMENT_ENABLED === 'false')
    return { ...result, status: 'disabled' };
  const index = await getActiveSourceIndex();
  if (!index) return result;
  const target = process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
  const host =
    process.env[
      target === 'production'
        ? 'WIKIDECKS_EXPECTED_PRODUCTION_DATABASE_HOST'
        : 'WIKIDECKS_EXPECTED_PREVIEW_DATABASE_HOST'
    ];
  if (!host) throw new Error('Enrichment requires an independently verified database host.');
  const connectionString = assertSourceIndexTarget(process.env, host, target);
  const deadline = Date.now() + Math.min(210000, Math.max(0, options.budgetMs ?? 210000));
  const maximum = Math.min(
    DAILY_ENRICHMENT_LIMIT,
    Math.max(1, Math.floor(options.maxArticles ?? DAILY_ENRICHMENT_LIMIT)),
  );
  const wikipedia =
    options.wikipedia ??
    createWikimediaBatchClient({ minDelayMs: 1000, deadline, maxRequests: 120 });
  const client =
    options.client ??
    new Client({
      connectionString,
      application_name: 'wikidecks-scheduled-catalogue-enrichment',
      connectionTimeoutMillis: 15000,
      query_timeout: 15000,
    });
  await client.connect();
  let locked = false;
  let progress: Progress;
  async function pause(
    status: Exclude<Status, 'disabled' | 'not-ready' | 'busy'>,
    retryAt: Date | null = null,
  ) {
    await client.query(
      'UPDATE catalogue_enrichment_state SET status=$2,retry_at=$3,updated_at=NOW() WHERE snapshot_id=$1',
      [index!.id, status, retryAt],
    );
    if (retryAt) result.retryAt = retryAt.toISOString();
    return { ...result, status };
  }
  async function checkStorage(articles: number) {
    const size = await client.query(
      'SELECT SUM(pg_database_size(oid))::float8 AS bytes FROM pg_database WHERE NOT datistemplate',
    );
    result.databaseBytes = Number(size.rows[0]?.bytes);
    return hasCatalogueStorageHeadroom(result.databaseBytes, articles);
  }
  async function saveCursor() {
    await client.query(
      'UPDATE catalogue_enrichment_state SET tier_position=$2,cursor_key=$3,updated_at=NOW() WHERE snapshot_id=$1',
      [index!.id, progress.tier_position, progress.cursor_key],
    );
  }
  async function commit(
    previews: ArticlePreview[],
    count: number,
    unavailable: number,
    cursor: string | null,
  ) {
    await client.query('BEGIN');
    try {
      // Activation cannot race this commit; network work happens outside the transaction.
      const active = await client.query(
        'SELECT active_snapshot_id FROM catalogue_index_state WHERE id=1 FOR SHARE',
      );
      if (active.rows[0]?.active_snapshot_id !== index!.id)
        throw new Error('Source snapshot changed during enrichment.');
      let inserted = 0;
      if (previews.length) {
        const rows = await client.query(
          `INSERT INTO catalogue_article_previews(snapshot_id,page_id,wiki_title,snippet,image_url,is_sensitive,artwork_checked,revision_id)
          SELECT $1,p."pageId",p."wikiTitle",p.snippet,p."imageUrl",p."isSensitive",p."artworkChecked",p."revisionId"
          FROM jsonb_to_recordset($2::jsonb) AS p("pageId" int,"wikiTitle" text,snippet text,"imageUrl" text,"isSensitive" boolean,"artworkChecked" boolean,"revisionId" bigint)
          ON CONFLICT(snapshot_id,page_id) DO UPDATE SET
            snippet=COALESCE(NULLIF(EXCLUDED.snippet,''),catalogue_article_previews.snippet),
            image_url=CASE WHEN EXCLUDED.artwork_checked THEN EXCLUDED.image_url ELSE catalogue_article_previews.image_url END,
            is_sensitive=catalogue_article_previews.is_sensitive OR EXCLUDED.is_sensitive,
            artwork_checked=catalogue_article_previews.artwork_checked OR EXCLUDED.artwork_checked,
            revision_id=EXCLUDED.revision_id,updated_at=NOW()
          RETURNING (xmax=0) AS inserted`,
          [index!.id, JSON.stringify(previews)],
        );
        inserted = rows.rows.filter((row) => row.inserted).length;
      }
      await client.query(
        `UPDATE catalogue_enrichment_state SET tier_position=$2,cursor_key=$3,processed=processed+$4,inserted=inserted+$5,unavailable=unavailable+$6,status='running',retry_at=NULL,last_error=NULL,updated_at=NOW() WHERE snapshot_id=$1`,
        [index!.id, progress.tier_position, cursor, count, inserted, unavailable],
      );
      await client.query('COMMIT');
      progress.cursor_key = cursor;
      result.newRows += inserted;
      result.unavailable += unavailable;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  try {
    await client.query("SET TIME ZONE 'UTC'");
    // An orphaned connection cannot retain the lock indefinitely after a hard timeout.
    await client.query("SET idle_session_timeout='300000'");
    const lock = await client.query(
      'SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked',
      [`wikidecks:catalogue-enrichment:${index.id}`],
    );
    if (!lock.rows[0]?.locked) return { ...result, status: 'busy' };
    locked = true;
    const ready = await client.query(
      `SELECT c.branch_key,b.status FROM catalogue_index_state c JOIN catalogue_browse_snapshots b ON b.snapshot_id=c.active_snapshot_id WHERE c.id=1 AND b.snapshot_id=$1`,
      [index.id],
    );
    if (
      ready.rows[0]?.branch_key !== (target === 'production' ? 'production' : 'vercel-preview') ||
      ready.rows[0]?.status !== 'ready'
    )
      return result;
    await client.query(
      'INSERT INTO catalogue_enrichment_state(snapshot_id) VALUES ($1) ON CONFLICT DO NOTHING',
      [index.id],
    );
    const state = await client.query<Progress>(
      'SELECT tier_position,cursor_key,daily_attempted,retry_at FROM catalogue_enrichment_state WHERE snapshot_id=$1',
      [index.id],
    );
    progress = state.rows[0]!;
    if (progress.retry_at && progress.retry_at.getTime() > Date.now())
      return { ...result, status: 'backoff', retryAt: progress.retry_at.toISOString() };
    await client.query(
      `UPDATE catalogue_enrichment_state SET daily_attempted=CASE WHEN daily_date=CURRENT_DATE THEN daily_attempted ELSE 0 END,daily_date=CURRENT_DATE,status='running',last_error=NULL,updated_at=NOW() WHERE snapshot_id=$1`,
      [index.id],
    );
    let repaired = 0;
    while (Date.now() + 30000 < deadline) {
      const daily = await client.query(
        'SELECT daily_attempted FROM catalogue_enrichment_state WHERE snapshot_id=$1',
        [index.id],
      );
      if (daily.rows[0].daily_attempted >= DAILY_ENRICHMENT_LIMIT)
        return await pause('daily-limit');
      if (result.attempted >= maximum) return await pause('budget');
      const remaining = Math.min(
        DAILY_ENRICHMENT_LIMIT - daily.rows[0].daily_attempted,
        maximum - result.attempted,
        20,
      );
      if (remaining <= 0) return await pause('daily-limit');
      if (!(await checkStorage(remaining))) return await pause('storage-paused');
      let candidates: EnrichmentCandidate[] = [];
      let cursor = progress.cursor_key;
      // Retry at most 100 incomplete screenings per run, no more often than daily.
      if (repaired < 100) {
        const pending = await client.query(
          `SELECT page_id AS "pageId",wiki_title AS "wikiTitle" FROM catalogue_article_previews WHERE snapshot_id=$1 AND NOT artwork_checked AND updated_at < NOW()-INTERVAL '24 hours' ORDER BY updated_at,page_id LIMIT $2`,
          [index.id, Math.min(remaining, 100 - repaired)],
        );
        candidates = pending.rows;
        repaired += candidates.length;
        if (!candidates.length) repaired = 100;
      }
      if (!candidates.length) {
        if (progress.tier_position >= tiers.length) return await pause('complete');
        const chunks = await client.query<BrowseChunk>(
          `SELECT * FROM catalogue_browse_chunks WHERE snapshot_id=$1 AND sort='atk' AND rarity=$2 AND ($3::text IS NULL OR first_key<$3) ORDER BY chunk_index DESC LIMIT 1`,
          [index.id, tiers[progress.tier_position], progress.cursor_key],
        );
        if (!chunks.rowCount) {
          progress.tier_position++;
          progress.cursor_key = null;
          await saveCursor();
          continue;
        }
        const rows = [...decodeBrowseChunk(chunks.rows[0]!)]
          .reverse()
          .filter((row) => !progress.cursor_key || row[0] < progress.cursor_key);
        const known = await client.query(
          'SELECT page_id FROM catalogue_article_previews WHERE snapshot_id=$1 AND page_id=ANY($2::int[]) AND artwork_checked',
          [index.id, rows.map((row) => row[1])],
        );
        const ids = new Set(known.rows.map((row) => row.page_id));
        const fresh = rows.filter((row) => !ids.has(row[1])).slice(0, remaining);
        if (!fresh.length) {
          progress.cursor_key = rows.at(-1)?.[0] ?? chunks.rows[0]!.first_key;
          await saveCursor();
          continue;
        }
        candidates = fresh.map((row) => ({ pageId: row[1], wikiTitle: row[2] }));
        cursor = fresh.at(-1)![0];
      }
      // Reserve before HTTP, so crashes and failures also consume the daily quota.
      const quota = await client.query(
        `UPDATE catalogue_enrichment_state SET daily_attempted=daily_attempted+$2,updated_at=NOW() WHERE snapshot_id=$1 AND daily_attempted+$2<=$3 RETURNING daily_attempted`,
        [index.id, candidates.length, DAILY_ENRICHMENT_LIMIT],
      );
      if (!quota.rowCount) return await pause('daily-limit');
      result.attempted += candidates.length;
      const batch = await wikipedia.enrich(candidates);
      if (!(await checkStorage(batch.previews.length))) return await pause('storage-paused');
      await commit(batch.previews, candidates.length, batch.unavailable, cursor);
    }
    return await pause('budget');
  } catch (error) {
    if (locked) {
      if (error instanceof WikimediaBatchBudgetError) return await pause('budget');
      const retryAt = new Date(
        Math.max(
          Date.now() + 3600000,
          error instanceof WikimediaBatchError ? (error.retryAt ?? 0) : 0,
        ),
      );
      await client.query(
        `UPDATE catalogue_enrichment_state SET status=$2,retry_at=$3,last_error=$4,updated_at=NOW() WHERE snapshot_id=$1`,
        [
          index.id,
          error instanceof WikimediaBatchError ? 'backoff' : 'error',
          retryAt,
          'Enrichment stopped before advancing its cursor; inspect server logs.',
        ],
      );
      if (error instanceof WikimediaBatchError)
        return { ...result, status: 'backoff', retryAt: retryAt.toISOString() };
    }
    throw error;
  } finally {
    await client.end();
  }
}
