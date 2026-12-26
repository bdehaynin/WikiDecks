import { Client } from 'pg';
import { explicitPostgresTls } from '../postgres-connection';
import { showsUndressedMinor } from '@/lib/sensitivity';
import { RARITY_TIERS } from '@/lib/scoring';
import { decodeBrowseChunk, type BrowseChunk } from './catalogue-browse';
import { getActiveSourceIndex } from './catalogue-source-index';
import { assertSourceIndexTarget } from './source-index-import-guard';
import { tookTooLong } from './transaction-errors';
import type { ArticlePreview } from './catalogue-enrichment';
import { CATALOGUE_GROWTH_BYTES_SQL, hasCatalogueStorageHeadroom } from './catalogue-storage';
import { getEnvironmentCardProfiles, type CardProfileHints } from './environment-card-profiles';
import { persistProfile } from './wiki-card-resolver';
import {
  seedRotatingThemeImports,
  takeQueuedThemeImports,
  type ThemeSeedResult,
} from './rotating-theme-imports';
import { normalizedTitle } from '@/lib/catalogue-browse';
import {
  createWikipediaRequestBudget,
  getImageFileCategoriesForProfiles,
  normalizeTitle,
  WikipediaBudgetExceededError,
  withWikipediaRequestBudget,
  type CardProfile,
} from '@/lib/wikipedia';

/** Default daily ceiling on attempted articles; `CATALOGUE_DAILY_LIMIT` overrides it. */
export const DAILY_ENRICHMENT_LIMIT = 100000;
/** Index chunks one views lookup may read before the pageviews API is used instead. */
const MAX_VIEW_LOOKUP_CHUNKS = 80;
export const CATALOGUE_WORKER_ROLE = 'wikidecks_catalogue_worker';
const tiers = [...RARITY_TIERS].reverse();
interface Progress {
  tier_position: number;
  cursor_key: string | null;
  incomplete_cursor_title: string | null;
  incomplete_backfill_complete: boolean;
  set_backfill_snapshot_id: string | null;
  set_backfill_cursor_title: string | null;
  set_backfill_complete: boolean;
  daily_is_current: boolean;
  daily_attempted: number;
  retry_at: Date | null;
}
interface CardImportCandidate {
  pageId: number | null;
  wikiTitle: string;
  /** 30-day views from the source index for this snapshot's window, when the row came from it. */
  views?: number | null;
  /** Browse key of the index row this candidate came from; the cursor after importing it. */
  key?: string;
}

/** Integer from the environment, clamped to [min, max]; the fallback when unset or invalid. */
function intFromEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;
}
function rateFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
}
/**
 * A write that failed only because another card was being saved at the same moment: a
 * deadlock (40P01), a serialization failure (40001) or a duplicate canonical title (23505).
 * Prisma reports these as P2034 / P2002, or carries the database code on its adapter error.
 */
const CONFLICT_CODES = new Set(['P2034', 'P2002', '40P01', '40001', '23505']);
export function isConcurrentWriteConflict(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const value = current as {
      code?: unknown;
      originalCode?: unknown;
      message?: unknown;
      meta?: { driverAdapterError?: unknown };
      cause?: unknown;
    };
    for (const code of [value.code, value.originalCode])
      if (typeof code === 'string' && CONFLICT_CODES.has(code)) return true;
    if (
      typeof value.message === 'string' &&
      /deadlock detected|could not serialize access/i.test(value.message)
    )
      return true;
    current = value.meta?.driverAdapterError ?? value.cause;
  }
  return false;
}
/**
 * The database refused or dropped the connection (a pooler login failure, too many
 * connections, a reset). The cards are fine; the run can resume after a short pause instead
 * of the hour-long backoff kept for unknown errors.
 */
const CONNECTION_CODES = new Set([
  '08000',
  '08001',
  '08003',
  '08006',
  '08P01',
  '53300',
  'P1001',
  'P1017',
]);
export function isConnectionFailure(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const value = current as {
      code?: unknown;
      originalCode?: unknown;
      message?: unknown;
      meta?: { driverAdapterError?: unknown };
      cause?: unknown;
    };
    for (const code of [value.code, value.originalCode])
      if (typeof code === 'string' && CONNECTION_CODES.has(code)) return true;
    if (
      typeof value.message === 'string' &&
      /too many connections|server login has been failing|connection terminated|ECONNRESET|Code: `08/i.test(
        value.message,
      )
    )
      return true;
    current = value.meta?.driverAdapterError ?? value.cause;
  }
  return false;
}
/** How long a run waits after a dropped or overloaded database before it resumes. */
export const CONNECTION_RETRY_MS = 2 * 60000;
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
  updatedRows: number;
  /** Size of the card and preview tables (what the storage guard measures). */
  catalogueBytes: number | null;
  /** Cards whose index pageviews were re-checked against the pageviews API this run. */
  pageviewSamples?: number;
  /** Of those, how many differed by more than 2% (or 5 views). */
  pageviewMismatches?: number;
  /** Imported cards scored with the fallback quality because the quality service failed. */
  qualityFallbacks?: number;
  /** Candidates whose pageviews came from the index instead of the pageviews API. */
  pageviewsFromIndex?: number;
  /** Batches retried after a transient upstream failure. */
  batchRetries?: number;
  /** Why a run stopped early, when it was not the time, article or daily budget. */
  stoppedReason?: string;
  /** Articles queued from each upcoming rotating theme's categories this run. */
  themeImports?: ThemeSeedResult[];
  /** Where the run's time went, in milliseconds. */
  timings?: { selectMs: number; wikipediaMs: number; persistMs: number; commitMs: number };
  /** Wikipedia requests sent this run by kind, retries included (see `requestKind`). */
  wikipediaRequests?: Record<string, number>;
  retryAt?: string;
}

/**
 * A failed batch's error for the job log. Prisma puts a code excerpt before the database's
 * own message, so a short cut showed only the excerpt; keep the code and the message's end.
 */
export function describeBatchError(error: Error): string {
  const code = (error as { code?: unknown }).code;
  const message = error.message.trim();
  const tail = message.length > 1500 ? `…${message.slice(-1500)}` : message;
  return `${error.name}${typeof code === 'string' ? ` [${code}]` : ''}: ${tail}`;
}

/** One bounded, serial tick. The direct session lock is shared with the manual runner. */
export async function runScheduledCatalogueEnrichment(
  options: {
    budgetMs?: number;
    maxArticles?: number;
    execution?: 'vercel' | 'external-worker';
    profiles?: (
      titles: readonly string[],
      hints?: CardProfileHints,
    ) => Promise<Array<CardProfile | null>>;
    persist?: (
      profile: CardProfile,
      prefetched?: { fileCategories?: readonly string[]; warmQuiz?: boolean },
    ) => Promise<{ id: string; wikiTitle: string; isSensitive: boolean }>;
    /** Image file categories for a batch of profiles, aligned with the input. */
    imageCategories?: (profiles: readonly CardProfile[]) => Promise<string[][]>;
    /** Queues articles for the upcoming rotating themes. Default: the hosted worker only. */
    seedThemeImports?: (client: Client) => Promise<ThemeSeedResult[]>;
    /** Waits between retries of a batch that failed upstream. Default: two for the worker. */
    batchRetryDelaysMs?: readonly number[];
    /** Wait before saving a card again after the database took too long. */
    slowSaveDelayMs?: number;
    client?: Client;
  } = {},
): Promise<EnrichmentTickResult> {
  const result: EnrichmentTickResult = {
    status: 'not-ready',
    newRows: 0,
    attempted: 0,
    unavailable: 0,
    updatedRows: 0,
    catalogueBytes: null,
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
  const external = options.execution === 'external-worker';
  if (external && new URL(connectionString).username !== CATALOGUE_WORKER_ROLE)
    throw new Error('The external worker requires its dedicated restricted database role.');
  // The hosted job passes its own budget (55 minutes by default); 350 is the hard ceiling.
  const maximumDuration = external ? 350 * 60000 : 210000;
  const deadline =
    Date.now() + Math.min(maximumDuration, Math.max(0, options.budgetMs ?? maximumDuration));
  const dailyLimit = intFromEnv('CATALOGUE_DAILY_LIMIT', DAILY_ENRICHMENT_LIMIT, 1, 1000000);
  const maximum = Math.min(
    dailyLimit,
    Math.max(1, Math.floor(options.maxArticles ?? (external ? dailyLimit : 1000))),
  );
  const client =
    options.client ??
    new Client({
      connectionString: explicitPostgresTls(connectionString),
      application_name: 'wikidecks-scheduled-catalogue-enrichment',
      connectionTimeoutMillis: 15000,
      query_timeout: 15000,
    });
  // A connection lost between two queries raises this event, and unheard it stops the process.
  // The next query fails with the reason instead, and the run ends in order.
  if (!options.client) client.on('error', () => undefined);
  const profiles = options.profiles ?? getEnvironmentCardProfiles;
  const persist = options.persist ?? persistProfile;
  const imageCategories = options.imageCategories ?? getImageFileCategoriesForProfiles;
  const batchRetryDelays = options.batchRetryDelaysMs ?? (external ? [15000, 60000] : []);
  const slowSaveDelayMs = options.slowSaveDelayMs ?? 5000;
  const timings = { selectMs: 0, wikipediaMs: 0, persistMs: 0, commitMs: 0 };
  // True while a batch's commit transaction is open on the session connection.
  let inTransaction = false;
  result.timings = timings;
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
    const size = await client.query(CATALOGUE_GROWTH_BYTES_SQL);
    result.catalogueBytes = Number(size.rows[0]?.bytes);
    return hasCatalogueStorageHeadroom(result.catalogueBytes, articles);
  }
  /**
   * 30-day views from the active index for titles that did not come from an index row
   * (collection-set members, cards being refreshed), keyed by normalised title. The index's
   * name-sorted chunks are found by key range, so a batch of alphabetically close titles
   * costs one query. Titles the index does not hold simply keep using the pageviews API.
   */
  async function indexViewsFor(titles: readonly string[]): Promise<Map<string, number>> {
    const views = new Map<string, number>();
    if (!titles.length) return views;
    const prefixes = [
      ...new Set(
        titles.map((title) => Buffer.from(normalizedTitle(title), 'utf8').toString('hex') + '!'),
      ),
    ];
    const chunks = await client.query<BrowseChunk>(
      `SELECT DISTINCT ON (chunk.rarity, chunk.chunk_index) chunk.*
       FROM unnest($2::text[]) AS wanted(prefix)
       JOIN catalogue_browse_chunks chunk
         ON chunk.snapshot_id=$1 AND chunk.sort='name'
        AND chunk.first_key <= (wanted.prefix || '~') COLLATE "C"
        AND chunk.last_key >= wanted.prefix COLLATE "C"
       ORDER BY chunk.rarity, chunk.chunk_index
       LIMIT $3`,
      [index!.id, prefixes, MAX_VIEW_LOOKUP_CHUNKS + 1],
    );
    // Widely scattered titles would pull too much index data; the API answers those instead.
    if (!chunks.rowCount || chunks.rowCount > MAX_VIEW_LOOKUP_CHUNKS) return views;
    const wanted = new Set(titles.map(normalizeTitle));
    for (const chunk of chunks.rows)
      for (const row of decodeBrowseChunk(chunk)) {
        const name = normalizeTitle(row[2]);
        if (wanted.has(name)) views.set(name, row[3]);
      }
    return views;
  }
  async function saveCursor() {
    await client.query(
      'UPDATE catalogue_enrichment_state SET card_tier_position=$2,card_cursor_key=$3,incomplete_cursor_title=$4,updated_at=NOW() WHERE snapshot_id=$1',
      [index!.id, progress.tier_position, progress.cursor_key, progress.incomplete_cursor_title],
    );
  }
  async function commit(
    previews: ArticlePreview[],
    count: number,
    unavailable: number,
    cursor: string | null,
    updated: number,
    incompleteCursorTitle: string | null,
    setCursorTitle: string | null,
  ) {
    await client.query('BEGIN');
    inTransaction = true;
    try {
      // Writes are scoped to this immutable snapshot. The worker has SELECT-only
      // access to activation state, so it cannot take FOR SHARE (requires UPDATE).
      const active = await client.query(
        'SELECT active_snapshot_id FROM catalogue_index_state WHERE id=1',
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
        `UPDATE catalogue_enrichment_state SET card_tier_position=$2,card_cursor_key=$3,incomplete_cursor_title=$4,set_backfill_cursor_title=$5,processed=processed+$6,inserted=inserted+$7,cards_inserted=cards_inserted+$8,cards_updated=cards_updated+$9,unavailable=unavailable+$10,status='running',retry_at=NULL,last_error=NULL,updated_at=NOW() WHERE snapshot_id=$1`,
        [
          index!.id,
          progress.tier_position,
          cursor,
          incompleteCursorTitle,
          setCursorTitle,
          count,
          inserted,
          count - unavailable - updated,
          updated,
          unavailable,
        ],
      );
      await client.query('COMMIT');
      inTransaction = false;
      progress.cursor_key = cursor;
      progress.incomplete_cursor_title = incompleteCursorTitle;
      progress.set_backfill_cursor_title = setCursorTitle;
      result.newRows += count - unavailable - updated;
      result.updatedRows += updated;
      result.unavailable += unavailable;
    } catch (error) {
      await client.query('ROLLBACK');
      inTransaction = false;
      throw error;
    }
  }
  try {
    await client.query("SET TIME ZONE 'UTC'");
    // An orphaned connection cannot retain the lock indefinitely after a hard timeout.
    await client.query("SET idle_session_timeout='300000'");
    if (external) {
      const privileges = await client.query(`SELECT current_user AS role,
        pg_has_role(current_user,'neon_superuser','MEMBER') AS administrator,
        has_table_privilege(current_user,'users','SELECT') AS reads_users,
        has_table_privilege(current_user,'user_cards','UPDATE') AS updates_ownership,
        has_table_privilege(current_user,'cards','SELECT') AS reads_cards,
        has_table_privilege(current_user,'cards','INSERT') AS inserts_cards,
        has_table_privilege(current_user,'cards','UPDATE') AS updates_cards,
        has_table_privilege(current_user,'cards','DELETE') AS deletes_cards,
        has_schema_privilege(current_user,'public','CREATE') AS creates_tables`);
      const access = privileges.rows[0];
      if (
        !access ||
        access.role !== CATALOGUE_WORKER_ROLE ||
        access.administrator ||
        access.reads_users ||
        access.updates_ownership ||
        !access.reads_cards ||
        !access.inserts_cards ||
        !access.updates_cards ||
        access.deletes_cards ||
        access.creates_tables
      )
        throw new Error('The external worker database role has unexpected privileges.');
    }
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
      'SELECT card_tier_position AS tier_position,card_cursor_key AS cursor_key,incomplete_cursor_title,incomplete_backfill_complete,set_backfill_snapshot_id,set_backfill_cursor_title,set_backfill_complete,(daily_date=CURRENT_DATE) AS daily_is_current,daily_attempted,retry_at FROM catalogue_enrichment_state WHERE snapshot_id=$1',
      [index.id],
    );
    progress = state.rows[0]!;
    if (progress.retry_at && progress.retry_at.getTime() > Date.now())
      return { ...result, status: 'backoff', retryAt: progress.retry_at.toISOString() };
    if (!progress.daily_is_current) {
      progress.set_backfill_cursor_title = null;
      progress.set_backfill_complete = false;
      await client.query(
        'UPDATE catalogue_enrichment_state SET set_backfill_cursor_title=NULL,set_backfill_complete=false,updated_at=NOW() WHERE snapshot_id=$1',
        [index.id],
      );
    }
    await client.query(
      `UPDATE catalogue_enrichment_state SET daily_attempted=CASE WHEN daily_date=CURRENT_DATE THEN daily_attempted ELSE 0 END,daily_date=CURRENT_DATE,status='running',last_error=NULL,updated_at=NOW() WHERE snapshot_id=$1`,
      [index.id],
    );
    // The external worker paces request starts and overlaps up to 3 requests (Wikimedia's
    // guidance); the Vercel path keeps its strictly serial one-per-second behaviour.
    const intervalMs = external
      ? intFromEnv('CATALOGUE_WIKIPEDIA_INTERVAL_MS', 350, 100, 5000)
      : 1000;
    const requestBudget = createWikipediaRequestBudget({
      deadline,
      maxRequests: external
        ? Math.ceil(Math.max(0, deadline - Date.now()) / intervalMs) + 100
        : 120,
      minIntervalMs: intervalMs,
      concurrency: external ? intFromEnv('CATALOGUE_WIKIPEDIA_CONCURRENCY', 3, 1, 3) : 1,
      // Keeps the session alive and notices a lost connection early. While the next batch is
      // fetched during a commit, this check must not land inside that transaction.
      beforeRequest: external
        ? async () => {
            if (!inTransaction) await client.query('SELECT 1');
          }
        : undefined,
    });
    // The same object the budget fills in, so every return path reports it.
    result.wikipediaRequests = requestBudget.requestsByKind;
    const verifySample = rateFromEnv('CATALOGUE_VERIFY_PAGEVIEWS_SAMPLE', 0.01);
    // Summaries come from the batched metrics request when possible (about 90% identical to
    // the REST summary text; articles it cannot judge still use the REST summary). Set
    // CATALOGUE_BATCH_SUMMARY=false to use the REST summary for every card.
    const batchSummary = process.env.CATALOGUE_BATCH_SUMMARY !== 'false';
    // Quality lookups (LiftWing) dominate each card's latency, so overlap more cards.
    const profileConcurrency = intFromEnv(
      'CATALOGUE_PROFILE_CONCURRENCY',
      external ? 16 : 4,
      1,
      24,
    );
    // Larger batches let metrics requests, quality lookups and image screening overlap; the
    // Vercel path keeps its small batches because its whole budget is a few minutes.
    const batchSize = intFromEnv('CATALOGUE_BATCH_SIZE', external ? 100 : 20, 1, 200);
    // Batches selected together and worked as a pipeline: the next batch is fetched from
    // Wikipedia while the current one is saved and committed. One batch means no overlap.
    const pipelineBatches = intFromEnv('CATALOGUE_PIPELINE_BATCHES', external ? 5 : 1, 1, 10);
    // Cards of one batch saved at once. Saving one card is a few database round trips plus
    // its triggers, so a serial loop left the worker waiting on the network for most of each
    // run. The Vercel path keeps one at a time.
    const persistConcurrency = intFromEnv('CATALOGUE_PERSIST_CONCURRENCY', external ? 6 : 1, 1, 8);

    // The upcoming rotating themes' own categories, listed on Wikipedia, so their Commons
    // and Uncommons are imported first (see rotating-theme-imports.ts). A failure here
    // only costs the theme queue, never the rest of the import.
    const seedThemeImports =
      options.seedThemeImports ??
      (external && process.env.ROTATING_THEME_IMPORTS !== 'false'
        ? (session: Client) =>
            withWikipediaRequestBudget(requestBudget, () => seedRotatingThemeImports(session))
        : null);
    if (seedThemeImports) {
      try {
        result.themeImports = await seedThemeImports(client);
      } catch (error) {
        if (error instanceof WikipediaBudgetExceededError) return await pause('budget');
        console.error(
          '[catalogue-enrichment] rotating theme queue failed:',
          error instanceof Error
            ? `${error.name}: ${error.message.slice(0, 300)}`
            : 'Unknown error',
        );
      }
    }

    /**
     * Saves one card, retrying the conflicts that saving cards side by side can cause: two
     * cards' triggers updating the same category counters in a different order (deadlock),
     * or two articles of one batch that resolve to the same canonical title.
     */
    async function persistWithRetry(
      profile: CardProfile,
      prefetched: { fileCategories?: readonly string[]; warmQuiz?: boolean },
    ) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await persist(profile, prefetched);
        } catch (error) {
          // Now and then a save meets the index upkeep of 3 million cards and passes the worker's
          // 15 s limit. Nothing was written, and the next try is normally quick.
          const slow = tookTooLong(error);
          if (attempt >= 3 || !(slow || isConcurrentWriteConflict(error))) throw error;
          const delay = slow ? slowSaveDelayMs : 50 + Math.random() * 200 * (attempt + 1);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    const isBlank = (profile: CardProfile) => profile.degraded?.includes('summary') ?? false;

    interface FetchedBatch {
      cardProfiles: Array<CardProfile | null>;
      available: CardProfile[];
      fileCategories: string[][];
    }

    /** Everything a batch needs from Wikipedia. Touches the database only to keep it alive. */
    async function fetchBatch(batch: readonly CardImportCandidate[]): Promise<FetchedBatch> {
      const wikipediaStarted = Date.now();
      try {
        const knownPageviews = new Map<string, number>();
        for (const candidate of batch)
          if (typeof candidate.views === 'number')
            knownPageviews.set(normalizeTitle(candidate.wikiTitle), candidate.views);
        result.pageviewsFromIndex = (result.pageviewsFromIndex ?? 0) + knownPageviews.size;
        // Index pageviews cover the same window as the profile, so those titles skip the
        // per-article pageviews request; a small sample is re-checked and reported.
        const hints: CardProfileHints = {
          batchSummary,
          profileConcurrency,
          qualityRetries: 2,
          withImageFileCategories: true,
          ...(knownPageviews.size
            ? {
                knownPageviews,
                pageviewVerification: {
                  sampleRate: verifySample,
                  onResult: ({ indexViews, apiViews }) => {
                    result.pageviewSamples = (result.pageviewSamples ?? 0) + 1;
                    if (
                      Math.abs(indexViews - apiViews) >
                      Math.max(5, 0.02 * Math.max(indexViews, apiViews))
                    )
                      result.pageviewMismatches = (result.pageviewMismatches ?? 0) + 1;
                  },
                },
              }
            : {}),
        };
        const titles = batch.map((candidate) => candidate.wikiTitle);
        let cardProfiles: Array<CardProfile | null> = [];
        // A transient upstream failure should cost seconds, not the rest of the run: retry the
        // same reserved batch a couple of times before giving up and backing off.
        for (let attempt = 0; ; attempt += 1) {
          try {
            cardProfiles = await withWikipediaRequestBudget(requestBudget, () =>
              profiles(titles, hints),
            );
            const blank = cardProfiles.filter((profile) => profile && isBlank(profile)).length;
            // New articles: try again while there is time, then stop only for an outage (nearly
            // every one blank). A few that always fail must not block the rest, nor may the pass
            // over incomplete cards, where they gather.
            const isNew = batch[0]?.key !== undefined;
            const share = blank / Math.max(1, cardProfiles.length);
            if (
              isNew &&
              blank >= 5 &&
              share > (batchRetryDelays[attempt] === undefined ? 0.8 : 0.3)
            )
              throw new Error('Wikipedia returned no summary for much of a batch.');
            break;
          } catch (error) {
            const delay = batchRetryDelays[attempt];
            if (
              error instanceof WikipediaBudgetExceededError ||
              delay === undefined ||
              Date.now() + delay + 60000 >= deadline
            )
              throw error;
            result.batchRetries = (result.batchRetries ?? 0) + 1;
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
        }
        if (cardProfiles.length !== batch.length)
          throw new Error('Wikipedia returned an incomplete profile batch.');
        // Storing a card with no text would hand it to players that way: the next index tries again.
        cardProfiles = cardProfiles.map((profile) =>
          profile && isBlank(profile) ? null : profile,
        );
        const available = cardProfiles.filter(
          (profile): profile is CardProfile => profile !== null,
        );
        // Images are screened in batched requests while the cards are built; anything the
        // profile source did not screen is looked up here, never one request per saved card.
        const unscreened = available.filter((profile) => profile.imageFileCategories === undefined);
        const fetched = unscreened.length
          ? await withWikipediaRequestBudget(requestBudget, () => imageCategories(unscreened))
          : [];
        if (fetched.length !== unscreened.length)
          throw new Error('Image screening returned an incomplete batch.');
        const fetchedFor = new Map(
          unscreened.map((profile, position) => [profile, fetched[position]!]),
        );
        const fileCategories = available.map(
          (profile) => profile.imageFileCategories ?? fetchedFor.get(profile)!,
        );
        return { cardProfiles, available, fileCategories };
      } finally {
        timings.wikipediaMs += Date.now() - wikipediaStarted;
      }
    }

    /**
     * Saves one fetched batch and commits it with its own cursor. Returns the run's final
     * result when the run must stop here, otherwise null.
     */
    async function storeBatch(
      batch: readonly CardImportCandidate[],
      { cardProfiles, available, fileCategories }: FetchedBatch,
      cursors: {
        cursor: string | null;
        incompleteCursorTitle: string | null;
        setCursorTitle: string | null;
      },
    ): Promise<EnrichmentTickResult | null> {
      const fallbackQuality = available.filter((profile) =>
        profile.degraded?.includes('quality'),
      ).length;
      // The quality score drives DEF. If the quality service fails for much of a batch (an
      // outage or rate limiting), stop rather than store thousands of wrongly scored cards.
      if (available.length >= 10 && fallbackQuality > available.length * 0.3) {
        const retryAt = new Date(Date.now() + 15 * 60000);
        await client.query(
          `UPDATE catalogue_enrichment_state SET status=$2,retry_at=$3,last_error=$4,updated_at=NOW() WHERE snapshot_id=$1`,
          [
            index!.id,
            'backoff',
            retryAt,
            'The article quality service failed for much of a batch; that batch was not stored.',
          ],
        );
        return {
          ...result,
          status: 'backoff',
          stoppedReason: 'quality-service',
          retryAt: retryAt.toISOString(),
        };
      }
      if (fallbackQuality)
        result.qualityFallbacks = (result.qualityFallbacks ?? 0) + fallbackQuality;
      if (!(await checkStorage(available.length))) return await pause('storage-paused');
      const persistStarted = Date.now();
      const existing = await client.query(
        'SELECT "wikiTitle" FROM cards WHERE "wikiTitle"=ANY($1::text[])',
        [available.map((profile) => profile.wikiTitle)],
      );
      const existingTitles = new Set(existing.rows.map((row) => row.wikiTitle));
      const saved: Array<{ id: string; wikiTitle: string; isSensitive: boolean }> = new Array(
        available.length,
      );
      let next = 0;
      const saveNext = async () => {
        while (next < available.length) {
          const position = next++;
          saved[position] = await persistWithRetry(available[position]!, {
            fileCategories: fileCategories[position]!,
            // The quiz cache lives in this process only; the worker exits after the run.
            ...(external ? { warmQuiz: false } : {}),
          });
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(persistConcurrency, available.length) }, saveNext),
      );
      timings.persistMs += Date.now() - persistStarted;
      const previews: ArticlePreview[] = available.flatMap((profile, position) => {
        const candidate = batch[cardProfiles.indexOf(profile)]!;
        return candidate.pageId === null
          ? []
          : [
              {
                pageId: candidate.pageId,
                wikiTitle: profile.wikiTitle,
                snippet: profile.description,
                imageUrl: showsUndressedMinor(fileCategories[position])
                  ? null
                  : (profile.thumbnailUrl ?? profile.imageUrl),
                isSensitive: saved[position]!.isSensitive,
                artworkChecked: true,
                revisionId: profile.revisionId ?? null,
              },
            ];
      });
      const unavailable = batch.length - available.length;
      const updated = available.filter((profile) => existingTitles.has(profile.wikiTitle)).length;
      const commitStarted = Date.now();
      await commit(
        previews,
        batch.length,
        unavailable,
        cursors.cursor,
        updated,
        cursors.incompleteCursorTitle,
        cursors.setCursorTitle,
      );
      timings.commitMs += Date.now() - commitStarted;
      return null;
    }

    while (Date.now() + 30000 < deadline) {
      const selectStarted = Date.now();
      const daily = await client.query(
        'SELECT CASE WHEN daily_date=CURRENT_DATE THEN daily_attempted ELSE 0 END AS daily_attempted FROM catalogue_enrichment_state WHERE snapshot_id=$1',
        [index.id],
      );
      if (daily.rows[0].daily_attempted >= dailyLimit) return await pause('daily-limit');
      if (result.attempted >= maximum) return await pause('budget');
      const remaining = Math.min(
        dailyLimit - daily.rows[0].daily_attempted,
        maximum - result.attempted,
        batchSize * pipelineBatches,
      );
      if (remaining <= 0) return await pause('daily-limit');
      if (!(await checkStorage(remaining))) return await pause('storage-paused');
      let candidates: CardImportCandidate[] = [];
      let cursor = progress.cursor_key;
      let incompleteCursorTitle = progress.incomplete_cursor_title;
      let setCursorTitle = progress.set_backfill_cursor_title;
      let source: 'set' | 'theme' | 'incomplete' | 'index' = 'index';
      {
        const activeSets = await client.query<{ active_snapshot_id: string | null }>(
          'SELECT active_snapshot_id FROM collection_set_state WHERE id=1',
        );
        const activeSnapshotId = activeSets.rows[0]?.active_snapshot_id ?? null;
        if (activeSnapshotId !== progress.set_backfill_snapshot_id) {
          progress.set_backfill_snapshot_id = activeSnapshotId;
          progress.set_backfill_cursor_title = null;
          progress.set_backfill_complete = activeSnapshotId === null;
          setCursorTitle = null;
          await client.query(
            'UPDATE catalogue_enrichment_state SET set_backfill_snapshot_id=$2,set_backfill_cursor_title=NULL,set_backfill_complete=$3,updated_at=NOW() WHERE snapshot_id=$1',
            [index.id, activeSnapshotId, progress.set_backfill_complete],
          );
        }
      }
      if (!progress.set_backfill_complete && progress.set_backfill_snapshot_id) {
        const setMembers = await client.query<{ wiki_title: string }>(
          `SELECT DISTINCT member.wiki_title
           FROM collection_set_members member
           WHERE member.snapshot_id=$1
             AND ($2::text IS NULL OR member.wiki_title>$2)
             AND NOT EXISTS (
               SELECT 1 FROM cards card
               WHERE card."wikiTitle"=member.wiki_title AND card.snippet<>'' AND card.extract<>'' AND card."statsVersion">=2
             )
           ORDER BY member.wiki_title
           LIMIT $3`,
          [progress.set_backfill_snapshot_id, progress.set_backfill_cursor_title, remaining],
        );
        if (setMembers.rowCount) {
          candidates = setMembers.rows.map((row) => ({ pageId: null, wikiTitle: row.wiki_title }));
          setCursorTitle = candidates.at(-1)!.wikiTitle;
          source = 'set';
        } else {
          progress.set_backfill_complete = true;
          progress.set_backfill_cursor_title = null;
          setCursorTitle = null;
          await client.query(
            'UPDATE catalogue_enrichment_state SET set_backfill_complete=true,set_backfill_cursor_title=NULL,updated_at=NOW() WHERE snapshot_id=$1',
            [index.id],
          );
        }
      }
      if (!candidates.length) {
        const themed = await takeQueuedThemeImports(
          client,
          // Taking marks them as tried: a run that stops loses at most these.
          Math.min(remaining, 100),
        );
        if (themed.length) {
          candidates = themed.map((wikiTitle) => ({ pageId: null, wikiTitle }));
          source = 'theme';
        }
      }
      if (!candidates.length && !progress.incomplete_backfill_complete) {
        const incomplete = await client.query(
          `SELECT "wikiTitle" FROM cards WHERE (snippet='' OR extract='' OR "statsVersion"<2) AND ($1::text IS NULL OR "wikiTitle">$1) ORDER BY "wikiTitle" LIMIT $2`,
          [progress.incomplete_cursor_title, remaining],
        );
        if (incomplete.rowCount) {
          candidates = incomplete.rows.map((row) => ({ pageId: null, wikiTitle: row.wikiTitle }));
          incompleteCursorTitle = candidates.at(-1)!.wikiTitle;
          source = 'incomplete';
        } else {
          progress.incomplete_backfill_complete = true;
          progress.incomplete_cursor_title = null;
          await client.query(
            'UPDATE catalogue_enrichment_state SET incomplete_backfill_complete=true,incomplete_cursor_title=NULL,updated_at=NOW() WHERE snapshot_id=$1',
            [index.id],
          );
        }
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
        const existing = await client.query(
          `SELECT "wikiTitle" FROM cards WHERE "wikiTitle"=ANY($1::text[]) AND snippet<>'' AND extract<>'' AND "statsVersion">=2`,
          [rows.map((row) => row[2])],
        );
        const titles = new Set(existing.rows.map((row) => row.wikiTitle));
        const fresh = rows.filter((row) => !titles.has(row[2])).slice(0, remaining);
        if (!fresh.length) {
          progress.cursor_key = rows.at(-1)?.[0] ?? chunks.rows[0]!.first_key;
          await saveCursor();
          continue;
        }
        candidates = fresh.map((row) => ({
          pageId: row[1],
          wikiTitle: row[2],
          views: row[3],
          key: row[0],
        }));
        cursor = fresh.at(-1)![0];
        source = 'index';
      }
      const batches: CardImportCandidate[][] = [];
      for (let start = 0; start < candidates.length; start += batchSize)
        batches.push(candidates.slice(start, start + batchSize));
      // Titles that did not come from an index row (set members, refreshed cards) get their
      // views from the index too when it holds them, which saves a pageviews request each.
      // Looked up per batch: alphabetically close titles keep each lookup to a few chunks.
      for (const batch of batches) {
        const withoutViews = batch.filter((candidate) => typeof candidate.views !== 'number');
        if (!withoutViews.length) continue;
        const indexViews = await indexViewsFor(
          withoutViews.map((candidate) => candidate.wikiTitle),
        );
        for (const candidate of withoutViews)
          candidate.views = indexViews.get(normalizeTitle(candidate.wikiTitle)) ?? null;
      }
      // Reserve before HTTP, so crashes and failures also consume the daily quota.
      const quota = await client.query(
        `UPDATE catalogue_enrichment_state SET daily_attempted=(CASE WHEN daily_date=CURRENT_DATE THEN daily_attempted ELSE 0 END)+$2,daily_date=CURRENT_DATE,updated_at=NOW() WHERE snapshot_id=$1 AND (CASE WHEN daily_date=CURRENT_DATE THEN daily_attempted ELSE 0 END)+$2<=$3 RETURNING daily_attempted`,
        [index.id, candidates.length, dailyLimit],
      );
      if (!quota.rowCount) return await pause('daily-limit');
      result.attempted += candidates.length;
      timings.selectMs += Date.now() - selectStarted;

      // Each batch commits with the cursor of its own last article, so a stop part-way through
      // the window resumes exactly after the last batch that was stored.
      const cursorsFor = (batch: readonly CardImportCandidate[]) => {
        const last = batch.at(-1)!;
        return {
          cursor: source === 'index' ? (last.key ?? cursor) : cursor,
          incompleteCursorTitle: source === 'incomplete' ? last.wikiTitle : incompleteCursorTitle,
          setCursorTitle: source === 'set' ? last.wikiTitle : setCursorTitle,
        };
      };
      // A fetch runs detached while the previous batch is saved; its failure is handled when
      // it is awaited, never as an unhandled rejection.
      const startFetch = (batch: readonly CardImportCandidate[]) => {
        const fetching = fetchBatch(batch);
        fetching.catch(() => undefined);
        return fetching;
      };
      let inFlight: Promise<FetchedBatch> | null = startFetch(batches[0]!);
      try {
        for (const [position, batch] of batches.entries()) {
          let fetched: FetchedBatch;
          try {
            fetched = await inFlight!;
          } catch (error) {
            inFlight = null;
            if (error instanceof WikipediaBudgetExceededError) return await pause('budget');
            throw error;
          }
          const upcoming = batches[position + 1];
          inFlight = upcoming ? startFetch(upcoming) : null;
          const stopped = await storeBatch(batch, fetched, cursorsFor(batch));
          if (stopped) return stopped;
        }
      } finally {
        // The run is ending with a fetch still in flight: let it settle before the session
        // closes, since its requests check the database connection.
        if (inFlight) await inFlight.catch(() => undefined);
      }
    }
    return await pause('budget');
  } catch (error) {
    if (locked) {
      if (error instanceof WikipediaBudgetExceededError) return await pause('budget');
      // The hosted job's log is the only place this failure is visible; name it there.
      if (external)
        console.error(
          '[catalogue-enrichment] batch failed:',
          error instanceof Error ? describeBatchError(error) : 'Unknown error',
        );
      const connection = isConnectionFailure(error);
      const slow = !connection && tookTooLong(error);
      const retryAt = new Date(Date.now() + (connection || slow ? CONNECTION_RETRY_MS : 3600000));
      await client.query(
        `UPDATE catalogue_enrichment_state SET status=$2,retry_at=$3,last_error=$4,updated_at=NOW() WHERE snapshot_id=$1`,
        [
          index.id,
          'backoff',
          retryAt,
          connection
            ? 'Database connection failed; the import resumes after a short pause.'
            : slow
              ? 'The database took too long to answer; the import resumes after a short pause.'
              : 'Card import stopped before advancing its cursor; inspect server logs.',
        ],
      );
      return {
        ...result,
        status: 'backoff',
        retryAt: retryAt.toISOString(),
        ...(connection ? { stoppedReason: 'database-connection' } : {}),
        ...(slow ? { stoppedReason: 'database-slow' } : {}),
      };
    }
    throw error;
  } finally {
    await client.end();
  }
}

/** True when a run stopped on a passing database problem and can go on after its short pause. */
export function canResumeSoon(result: EnrichmentTickResult): boolean {
  return (
    result.status === 'backoff' &&
    (result.stoppedReason === 'database-connection' || result.stoppedReason === 'database-slow')
  );
}

/**
 * Starts a run again when the database refuses its first connection, which throws before there
 * is a result to resume from. The previous run's connections take five minutes to close, so
 * with another job on the same role a new run can find every place taken.
 */
export async function startWhenConnected<T>(
  run: () => Promise<T>,
  { tries = 5, waitMs = CONNECTION_RETRY_MS }: { tries?: number; waitMs?: number } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= tries || !isConnectionFailure(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

/** Adds the counts of a resumed run to the earlier part of the same job; the latest status wins. */
export function mergeTickResults(
  earlier: EnrichmentTickResult,
  later: EnrichmentTickResult,
): EnrichmentTickResult {
  const sum = (a?: number, b?: number) =>
    a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
  const requests = { ...earlier.wikipediaRequests };
  for (const [kind, count] of Object.entries(later.wikipediaRequests ?? {}))
    requests[kind] = (requests[kind] ?? 0) + count;
  const timings =
    earlier.timings && later.timings
      ? {
          selectMs: earlier.timings.selectMs + later.timings.selectMs,
          wikipediaMs: earlier.timings.wikipediaMs + later.timings.wikipediaMs,
          persistMs: earlier.timings.persistMs + later.timings.persistMs,
          commitMs: earlier.timings.commitMs + later.timings.commitMs,
        }
      : (later.timings ?? earlier.timings);
  return {
    ...later,
    newRows: earlier.newRows + later.newRows,
    attempted: earlier.attempted + later.attempted,
    unavailable: earlier.unavailable + later.unavailable,
    updatedRows: earlier.updatedRows + later.updatedRows,
    catalogueBytes: later.catalogueBytes ?? earlier.catalogueBytes,
    pageviewSamples: sum(earlier.pageviewSamples, later.pageviewSamples),
    pageviewMismatches: sum(earlier.pageviewMismatches, later.pageviewMismatches),
    qualityFallbacks: sum(earlier.qualityFallbacks, later.qualityFallbacks),
    pageviewsFromIndex: sum(earlier.pageviewsFromIndex, later.pageviewsFromIndex),
    batchRetries: sum(earlier.batchRetries, later.batchRetries),
    themeImports: later.themeImports ?? earlier.themeImports,
    timings,
    wikipediaRequests: Object.keys(requests).length ? requests : undefined,
  };
}

/** A run must have worked at least this long before it starts the next one. */
export const MIN_CHAINED_RUN_SECONDS = 30 * 60;
/**
 * Whether a finished worker run should start the next one straight away. Only a run that used
 * its whole time budget does; one that stopped for any other reason (an error, a cooldown, the
 * daily ceiling, the storage ceiling, nothing left to import) leaves the next start to the
 * schedule, so a failure can never loop.
 */
export function shouldStartNextRun(result: EnrichmentTickResult, elapsedSeconds: number): boolean {
  return result.status === 'budget' && elapsedSeconds >= MIN_CHAINED_RUN_SECONDS;
}
