import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { Client } from 'pg';
vi.mock('./catalogue-source-index', () => ({ getActiveSourceIndex: vi.fn() }));
vi.mock('./source-index-import-guard', () => ({
  assertSourceIndexTarget: vi.fn(() => 'postgres://verified'),
}));
vi.mock('./catalogue-browse-chunks', () => ({ decodeBrowseChunk: vi.fn() }));
vi.mock('./environment-card-profiles', () => ({ getEnvironmentCardProfiles: vi.fn() }));
vi.mock('./wiki-card-resolver', () => ({ persistProfile: vi.fn() }));
vi.mock('@/lib/wikipedia', () => ({
  WikipediaBudgetExceededError: class WikipediaBudgetExceededError extends Error {},
  normalizeTitle: (title: string) => title,
  getImageFileCategoriesForProfiles: vi.fn(async (profiles: unknown[]) => profiles.map(() => [])),
  createWikipediaRequestBudget: vi.fn((options) => ({ ...options, requests: 0 })),
  withWikipediaRequestBudget: vi.fn((_budget, operation) => operation()),
}));
import { getActiveSourceIndex } from './catalogue-source-index';
import { decodeBrowseChunk } from './catalogue-browse-chunks';
import {
  runScheduledCatalogueEnrichment,
  DAILY_ENRICHMENT_LIMIT,
  canResumeSoon,
  CONNECTION_RETRY_MS,
  isConcurrentWriteConflict,
  startWhenConnected,
} from './scheduled-catalogue-enrichment';
import { assertSourceIndexTarget } from './source-index-import-guard';
import {
  WikipediaBudgetExceededError,
  createWikipediaRequestBudget,
  type CardProfile,
} from '@/lib/wikipedia';
import { hasCatalogueStorageHeadroom } from './catalogue-storage';
import type { CardProfileHints } from './environment-card-profiles';

/** The ceiling is opt-in; these tests set it through CATALOGUE_MAX_MIB. */
const CEILING_BYTES = 700 * 1024 ** 2;

const snapshot = 'a'.repeat(32);
let bytes: number,
  locked: boolean,
  daily: number,
  backfillDone: boolean,
  setBackfillDone: boolean,
  setCursorTitle: string | null,
  setMembers: string[],
  retry: Date | null,
  cursor: string | null,
  known: string[],
  incomplete: string[],
  existingTitles: string[],
  failCommit: boolean,
  nameChunks: unknown[],
  themeQueue: string[];
const query = vi.fn();
const end = vi.fn(async () => {});
const client = { connect: vi.fn(async () => {}), query, end } as unknown as Client;
const profiles = vi.fn();
const persist = vi.fn();
function run() {
  return runScheduledCatalogueEnrichment({ client, profiles, persist, maxArticles: 1 });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(assertSourceIndexTarget).mockReturnValue('postgres://verified');
  vi.stubEnv('WIKIDECKS_EXPECTED_PREVIEW_DATABASE_HOST', 'verified');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('CATALOGUE_ENRICHMENT_ENABLED', 'true');
  vi.stubEnv('CATALOGUE_MAX_MIB', '700');
  bytes = 400 * 1024 ** 2;
  locked = true;
  daily = 0;
  backfillDone = true;
  setBackfillDone = false;
  setCursorTitle = null;
  setMembers = [];
  retry = null;
  cursor = null;
  known = [];
  incomplete = [];
  existingTitles = [];
  failCommit = false;
  nameChunks = [];
  themeQueue = [];
  vi.mocked(getActiveSourceIndex).mockResolvedValue({ id: snapshot } as never);
  vi.mocked(decodeBrowseChunk).mockReturnValue([
    ['001', 1, 'First', 100, 1000],
    ['002', 2, 'Second', 200, 1000],
  ]);
  profiles.mockImplementation(async (titles: string[]) =>
    titles.map((wikiTitle) => ({
      wikiTitle,
      displayTitle: wikiTitle,
      description: 'Description',
      extract: 'Full article text',
      imageUrl: null,
      thumbnailUrl: null,
      customImageUrl: null,
      isCustomArtwork: false,
      pageUrl: `https://en.wikipedia.org/wiki/${wikiTitle}`,
      wikibaseItem: null,
      atk: 100,
      def: 100,
      rarity: 'COMMON',
      rarityLabel: 'Common',
      raritySlug: 'common',
      power: 100,
      pageviews: 100,
      pageviewWindow: { days: 30, startDate: '2026-09-01', endDate: '2026-09-30' },
      categories: [],
      pageImageFileName: null,
      metrics: {
        sizeBytes: 1000,
        referenceCount: 1,
        categoryCount: 1,
        internalLinkCount: 1,
        internalLinks: [],
        lastRevisionTimestamp: null,
        metricsTruncated: false,
      },
      stats: {} as CardProfile['stats'],
      degraded: [],
    })),
  );
  persist.mockImplementation(async (profile: CardProfile) => ({
    id: profile.wikiTitle,
    wikiTitle: profile.wikiTitle,
    isSensitive: false,
  }));
  query.mockImplementation(async (sql: string, args: unknown[] = []) => {
    if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked }], rowCount: 1 };
    if (sql.startsWith('SELECT c.branch_key'))
      return { rows: [{ branch_key: 'vercel-preview', status: 'ready' }], rowCount: 1 };
    if (sql.startsWith('SELECT card_tier_position'))
      return {
        rows: [
          {
            tier_position: 0,
            cursor_key: cursor,
            incomplete_cursor_title: null,
            incomplete_backfill_complete: backfillDone,
            set_backfill_snapshot_id: 'b'.repeat(32),
            set_backfill_cursor_title: setCursorTitle,
            set_backfill_complete: setBackfillDone,
            daily_is_current: true,
            daily_attempted: daily,
            retry_at: retry,
          },
        ],
        rowCount: 1,
      };
    if (sql.includes('FROM collection_set_state'))
      return { rows: [{ active_snapshot_id: 'b'.repeat(32) }], rowCount: 1 };
    if (sql.includes("chunk.sort='name'")) return { rows: nameChunks, rowCount: nameChunks.length };
    if (sql.startsWith('SELECT DISTINCT member.wiki_title')) {
      const after = args[1] as string | null;
      const rows = setMembers.filter(
        (title) => (!after || title > after) && !known.includes(title),
      );
      return {
        rows: rows.slice(0, Number(args[2])).map((wiki_title) => ({ wiki_title })),
        rowCount: Math.min(rows.length, Number(args[2])),
      };
    }
    if (sql.startsWith('SELECT CASE WHEN daily_date'))
      return { rows: [{ daily_attempted: daily }], rowCount: 1 };
    if (sql.includes('pg_total_relation_size')) return { rows: [{ bytes }], rowCount: 1 };
    if (sql.startsWith('SELECT * FROM catalogue_browse_chunks')) return { rows: [{}], rowCount: 1 };
    if (sql.includes('"statsVersion">=2'))
      return { rows: known.map((wikiTitle) => ({ wikiTitle })), rowCount: known.length };
    if (sql.startsWith('SELECT "wikiTitle" FROM cards WHERE (snippet'))
      return { rows: incomplete.map((wikiTitle) => ({ wikiTitle })), rowCount: incomplete.length };
    if (sql.startsWith('SELECT "wikiTitle" FROM cards'))
      return {
        rows: existingTitles.map((wikiTitle) => ({ wikiTitle })),
        rowCount: existingTitles.length,
      };
    if (sql.includes('RETURNING daily_attempted')) {
      daily += Number(args[1]);
      return { rows: [{ daily_attempted: daily }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE rotating_theme_import_queue')) {
      const taken = themeQueue.splice(0, Number(args[0]));
      return { rows: taken.map((wiki_title) => ({ wiki_title })), rowCount: taken.length };
    }
    if (sql.startsWith('SELECT active_snapshot_id'))
      return { rows: [{ active_snapshot_id: snapshot }], rowCount: 1 };
    if (sql.startsWith('INSERT INTO catalogue_article_previews')) {
      if (failCommit) throw new Error('Write failed');
      return { rows: [{ inserted: true }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
});
afterEach(() => vi.unstubAllEnvs());
it('uses a reserved margin and fails closed on invalid size measurements', () => {
  expect(hasCatalogueStorageHeadroom(NaN)).toBe(false);
  expect(hasCatalogueStorageHeadroom(CEILING_BYTES - 20 * 32768)).toBe(false);
  expect(hasCatalogueStorageHeadroom(400 * 1024 ** 2)).toBe(true);
});
it('prevents overlap with the manual importer and closes the direct connection', async () => {
  locked = false;
  expect((await run()).status).toBe('busy');
  expect(profiles).not.toHaveBeenCalled();
  expect(end).toHaveBeenCalled();
});
it('stops before requesting metadata when gameplay storage needs protection', async () => {
  bytes = CEILING_BYTES;
  expect((await run()).status).toBe('storage-paused');
  expect(profiles).not.toHaveBeenCalled();
  expect(daily).toBe(0);
});
it('honors persisted backoff and daily quotas across invocations', async () => {
  retry = new Date(Date.now() + 86400000);
  expect((await run()).status).toBe('backoff');
  retry = null;
  daily = DAILY_ENRICHMENT_LIMIT;
  expect((await run()).status).toBe('daily-limit');
  expect(profiles).not.toHaveBeenCalled();
});
it('requires dedicated credentials for the separate worker before connecting', async () => {
  vi.mocked(assertSourceIndexTarget).mockReturnValue('postgres://neondb_owner@verified/neondb');
  await expect(
    runScheduledCatalogueEnrichment({ client, execution: 'external-worker' }),
  ).rejects.toThrow('dedicated restricted');
  expect(client.connect).not.toHaveBeenCalled();
});
it('rejects unexpectedly broad privileges even when the role name is correct', async () => {
  vi.mocked(assertSourceIndexTarget).mockReturnValue(
    'postgres://wikidecks_catalogue_worker@verified/neondb',
  );
  await expect(
    runScheduledCatalogueEnrichment({ client, execution: 'external-worker' }),
  ).rejects.toThrow('unexpected privileges');
  expect(profiles).not.toHaveBeenCalled();
});
it('reserves quota before HTTP and atomically commits metadata with its cursor', async () => {
  const result = await run();
  expect(result).toMatchObject({ newRows: 1, attempted: 1, status: 'budget' });
  expect(profiles).toHaveBeenCalledWith(
    ['Second'],
    expect.objectContaining({ knownPageviews: new Map([['Second', 200]]) }),
  );
  expect(persist).toHaveBeenCalledTimes(1);
  const statements = query.mock.calls.map(([sql]) => String(sql));
  expect(statements.indexOf('BEGIN')).toBeLessThan(
    statements.findIndex((sql) => sql.startsWith('INSERT INTO catalogue_article_previews')),
  );
  const update = query.mock.calls.find(([sql]) => String(sql).includes('processed=processed+'));
  expect(update?.[1]?.slice(0, 6)).toEqual([snapshot, 0, '002', null, null, 1]);
  expect(statements.indexOf('COMMIT')).toBeGreaterThan(statements.indexOf(String(update?.[0])));
  expect(daily).toBe(1);
});
it('resumes strictly after the persisted cursor instead of repeating completed articles', async () => {
  cursor = '002';
  await run();
  expect(profiles).toHaveBeenCalledWith(
    ['First'],
    expect.objectContaining({ knownPageviews: new Map([['First', 100]]) }),
  );
});
it('enriches missing set members before the ordinary catalogue cursor and persists the set cursor', async () => {
  backfillDone = false;
  incomplete = ['Ordinary card'];
  setMembers = ['Featured set member'];
  const result = await run();
  expect(profiles).toHaveBeenCalledWith(['Featured set member'], {
    batchSummary: true,
    profileConcurrency: 4,
    qualityRetries: 2,
    withImageFileCategories: true,
  });
  expect(result).toMatchObject({ newRows: 1, attempted: 1 });
  const update = query.mock.calls.find(([sql]) =>
    String(sql).includes('set_backfill_cursor_title=$5'),
  );
  expect(update?.[1]?.[4]).toBe('Featured set member');
});

it('refreshes existing cards missing full profile fields before importing new index rows', async () => {
  backfillDone = false;
  incomplete = ['Legacy card'];
  existingTitles = ['Legacy card'];
  profiles.mockImplementation(async (titles: string[]) =>
    titles.map((title) => ({
      ...({} as CardProfile),
      wikiTitle: title,
      description: 'New summary',
      extract: 'Full extract',
    })),
  );
  const result = await run();
  expect(profiles).toHaveBeenCalledWith(['Legacy card'], {
    batchSummary: true,
    profileConcurrency: 4,
    qualityRetries: 2,
    withImageFileCategories: true,
  });
  expect(persist).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({ newRows: 0, updatedRows: 1, attempted: 1 });
});
it('persists upstream cooldown without advancing a failed batch', async () => {
  profiles.mockRejectedValue(new Error('upstream unavailable'));
  expect((await run()).status).toBe('backoff');
  expect(daily).toBe(1);
  expect(query.mock.calls.some(([sql]) => String(sql).includes('processed=processed+'))).toBe(
    false,
  );
});
it('yields at HTTP/time budgets without committing incomplete screening', async () => {
  profiles.mockRejectedValue(new WikipediaBudgetExceededError());
  expect((await run()).status).toBe('budget');
  expect(
    query.mock.calls.some(([sql]) =>
      String(sql).startsWith('INSERT INTO catalogue_article_previews'),
    ),
  ).toBe(false);
});
it('rolls back a failed write without advancing the durable cursor', async () => {
  failCommit = true;
  const outcome = await run();
  expect(
    query.mock.calls.some(([sql]) =>
      String(sql).startsWith('INSERT INTO catalogue_article_previews'),
    ),
  ).toBe(true);
  expect(outcome.status).toBe('backoff');
  expect(query).toHaveBeenCalledWith('ROLLBACK');
  expect(query.mock.calls.some(([sql]) => String(sql).includes('processed=processed+'))).toBe(
    false,
  );
  expect(end).toHaveBeenCalled();
});
it('checks storage again after HTTP, accounting for concurrent gameplay growth', async () => {
  profiles.mockImplementation(async (titles: string[]) => {
    bytes = CEILING_BYTES;
    return titles.map(() => null);
  });
  expect((await run()).status).toBe('storage-paused');
  expect(query.mock.calls.some(([sql]) => String(sql).includes('processed=processed+'))).toBe(
    false,
  );
});

it('keeps the Vercel path serial and paced at one request per second', async () => {
  await run();
  expect(createWikipediaRequestBudget).toHaveBeenCalledWith(
    expect.objectContaining({ concurrency: 1, minIntervalMs: 1000, maxRequests: 120 }),
  );
});
it('stops at a lower CATALOGUE_DAILY_LIMIT than the default', async () => {
  vi.stubEnv('CATALOGUE_DAILY_LIMIT', '5');
  daily = 5;
  expect((await run()).status).toBe('daily-limit');
  expect(profiles).not.toHaveBeenCalled();
});
it('reports how many sampled index pageviews disagree with the pageviews API', async () => {
  profiles.mockImplementation(async (titles: string[], hints?: CardProfileHints) => {
    const views = hints?.knownPageviews?.get(titles[0]!) ?? 0;
    hints?.pageviewVerification?.onResult({
      title: titles[0]!,
      indexViews: views,
      apiViews: views,
    });
    hints?.pageviewVerification?.onResult({
      title: titles[0]!,
      indexViews: views,
      apiViews: views * 2,
    });
    return titles.map((title) => ({ ...({} as CardProfile), wikiTitle: title }));
  });
  const result = await run();
  expect(result).toMatchObject({ pageviewSamples: 2, pageviewMismatches: 1 });
});

it('can fall back to REST summaries and tune profile concurrency through the environment', async () => {
  vi.stubEnv('CATALOGUE_BATCH_SUMMARY', 'false');
  vi.stubEnv('CATALOGUE_PROFILE_CONCURRENCY', '6');
  await run();
  expect(profiles).toHaveBeenCalledWith(
    ['Second'],
    expect.objectContaining({ batchSummary: false, profileConcurrency: 6 }),
  );
});

it('screens a batch of images in one step and hands the result to each save', async () => {
  const imageCategories = vi.fn(async (items: readonly CardProfile[]) =>
    items.map(() => ['Nude photographs']),
  );
  await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    imageCategories,
    maxArticles: 1,
  });
  expect(imageCategories).toHaveBeenCalledTimes(1);
  expect(persist).toHaveBeenCalledWith(expect.objectContaining({ wikiTitle: 'Second' }), {
    fileCategories: ['Nude photographs'],
  });
});
it('pauses without saving when the request budget runs out during image screening', async () => {
  const imageCategories = vi.fn(async () => {
    throw new WikipediaBudgetExceededError();
  });
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    imageCategories,
    maxArticles: 1,
  });
  expect(result.status).toBe('budget');
  expect(persist).not.toHaveBeenCalled();
  expect(query.mock.calls.some(([sql]) => String(sql).includes('processed=processed+'))).toBe(
    false,
  );
});
it('takes pageviews for set members from the index when it holds them', async () => {
  backfillDone = false;
  setMembers = ['Second'];
  nameChunks = [{}];
  const result = await run();
  expect(profiles).toHaveBeenCalledWith(
    ['Second'],
    expect.objectContaining({ knownPageviews: new Map([['Second', 200]]) }),
  );
  expect(result.pageviewsFromIndex).toBe(1);
});
it('leaves pageviews to the API when the titles are too scattered across the index', async () => {
  backfillDone = false;
  setMembers = ['Second'];
  nameChunks = Array.from({ length: 81 }, () => ({}));
  await run();
  expect(profiles.mock.calls[0]?.[1]).not.toHaveProperty('knownPageviews');
});
it('imports larger batches when CATALOGUE_BATCH_SIZE asks for them', async () => {
  vi.stubEnv('CATALOGUE_BATCH_SIZE', '25');
  setMembers = Array.from({ length: 30 }, (_, n) => `Member ${String(n).padStart(2, '0')}`);
  await runScheduledCatalogueEnrichment({ client, profiles, persist, maxArticles: 25 });
  expect(profiles.mock.calls[0]?.[0]).toHaveLength(25);
  expect(persist).toHaveBeenCalledTimes(25);
});
it('retries a batch after a transient upstream failure instead of ending the run', async () => {
  profiles
    .mockRejectedValueOnce(new Error('upstream hiccup'))
    .mockImplementation(async (titles: string[]) =>
      titles.map((title) => ({ ...({} as CardProfile), wikiTitle: title })),
    );
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 1,
    batchRetryDelaysMs: [0, 0],
  });
  expect(result).toMatchObject({ newRows: 1, batchRetries: 1, status: 'budget' });
  expect(daily).toBe(1);
});
it('does not retry on the Vercel path, which has only minutes to spend', async () => {
  profiles.mockRejectedValue(new Error('upstream unavailable'));
  expect((await run()).status).toBe('backoff');
  expect(profiles).toHaveBeenCalledTimes(1);
});
it('stops without saving when the quality service fails for much of a batch', async () => {
  setMembers = Array.from({ length: 12 }, (_, n) => `Member ${String(n).padStart(2, '0')}`);
  profiles.mockImplementation(async (titles: string[]) =>
    titles.map((title, n) => ({
      ...({} as CardProfile),
      wikiTitle: title,
      degraded: n < 6 ? ['quality'] : [],
    })),
  );
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 12,
  });
  expect(result).toMatchObject({ status: 'backoff', stoppedReason: 'quality-service', newRows: 0 });
  expect(result.retryAt).toBeDefined();
  expect(persist).not.toHaveBeenCalled();
  expect(query.mock.calls.some(([sql]) => String(sql).includes('processed=processed+'))).toBe(
    false,
  );
});
it('still saves a batch with only a few fallback quality scores and reports them', async () => {
  setMembers = Array.from({ length: 12 }, (_, n) => `Member ${String(n).padStart(2, '0')}`);
  profiles.mockImplementation(async (titles: string[]) =>
    titles.map((title, n) => ({
      ...({} as CardProfile),
      wikiTitle: title,
      degraded: n < 2 ? ['quality'] : [],
    })),
  );
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 12,
  });
  expect(result).toMatchObject({ newRows: 12, qualityFallbacks: 2 });
});
it('reports where the run spent its time', async () => {
  const result = await run();
  expect(result.timings).toEqual({
    selectMs: expect.any(Number),
    wikipediaMs: expect.any(Number),
    persistMs: expect.any(Number),
    commitMs: expect.any(Number),
  });
});

it('uses image categories the profiles already carry and fetches none again', async () => {
  const imageCategories = vi.fn(async (items: readonly CardProfile[]) => items.map(() => []));
  profiles.mockImplementation(async (titles: string[]) =>
    titles.map((title) => ({
      ...({} as CardProfile),
      wikiTitle: title,
      imageFileCategories: ['Erotic art'],
    })),
  );
  await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    imageCategories,
    maxArticles: 1,
  });
  expect(profiles.mock.calls[0]?.[1]).toMatchObject({ withImageFileCategories: true });
  expect(imageCategories).not.toHaveBeenCalled();
  expect(persist).toHaveBeenCalledWith(expect.objectContaining({ wikiTitle: 'Second' }), {
    fileCategories: ['Erotic art'],
  });
});

it('keeps a photo filed under undressed minors out of the previews', async () => {
  const imageUrl = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo.jpg';
  const previewWith = async (imageFileCategories: string[]) => {
    query.mockClear();
    profiles.mockImplementation(async (titles: string[]) =>
      titles.map((title) => ({
        ...({} as CardProfile),
        wikiTitle: title,
        imageUrl,
        imageFileCategories,
      })),
    );
    await runScheduledCatalogueEnrichment({ client, profiles, persist, maxArticles: 1 });
    const insert = query.mock.calls.find(([sql]) =>
      String(sql).startsWith('INSERT INTO catalogue_article_previews'),
    )!;
    return JSON.parse((insert[1] as string[])[1]!)[0].imageUrl;
  };
  expect(await previewWith(['Topless girls'])).toBeNull();
});

/** Committed cursors, in commit order: [index cursor, incomplete title, set title, count]. */
function commits() {
  return query.mock.calls
    .filter(([sql]) => String(sql).includes('processed=processed+'))
    .map(([, args]) => (args as unknown[]).slice(2, 6));
}
function members(count: number) {
  return Array.from({ length: count }, (_, n) => `M${String(n).padStart(2, '0')}`);
}
const asProfiles = async (titles: string[]) =>
  titles.map((title) => ({ ...({} as CardProfile), wikiTitle: title }));

it('fetches the next batch while the current one is being saved', async () => {
  vi.stubEnv('CATALOGUE_BATCH_SIZE', '2');
  vi.stubEnv('CATALOGUE_PIPELINE_BATCHES', '3');
  setMembers = members(6);
  profiles.mockImplementation(asProfiles);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  persist.mockImplementation(async (profile: CardProfile) => {
    if (profile.wikiTitle === 'M00') await gate;
    return { id: profile.wikiTitle, wikiTitle: profile.wikiTitle, isSensitive: false };
  });
  const running = runScheduledCatalogueEnrichment({ client, profiles, persist, maxArticles: 6 });
  // The first save is blocked, yet the second batch's fetch has already started.
  await vi.waitFor(() => expect(profiles).toHaveBeenCalledTimes(2));
  expect(profiles.mock.calls[1]?.[0]).toEqual(['M02', 'M03']);
  expect(commits()).toHaveLength(0);
  release();
  const result = await running;
  expect(result).toMatchObject({ newRows: 6, attempted: 6, status: 'budget' });
  expect(profiles.mock.calls.map(([titles]) => titles)).toEqual([
    ['M00', 'M01'],
    ['M02', 'M03'],
    ['M04', 'M05'],
  ]);
  expect(persist.mock.calls.map(([profile]) => profile.wikiTitle)).toEqual(members(6));
  // One quota reservation for the window; one commit per batch, each with its own cursor.
  expect(daily).toBe(6);
  expect(commits()).toEqual([
    [null, null, 'M01', 2],
    [null, null, 'M03', 2],
    [null, null, 'M05', 2],
  ]);
});
it('commits index batches in order, each with the key of its own last article', async () => {
  vi.stubEnv('CATALOGUE_BATCH_SIZE', '1');
  vi.stubEnv('CATALOGUE_PIPELINE_BATCHES', '2');
  profiles.mockImplementation(asProfiles);
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 2,
  });
  expect(result).toMatchObject({ newRows: 2, attempted: 2 });
  expect(profiles.mock.calls.map(([titles]) => titles)).toEqual([['Second'], ['First']]);
  expect(commits()).toEqual([
    ['002', null, null, 1],
    ['001', null, null, 1],
  ]);
});
it('keeps the batches already stored when a later fetch in the window fails', async () => {
  vi.stubEnv('CATALOGUE_BATCH_SIZE', '2');
  vi.stubEnv('CATALOGUE_PIPELINE_BATCHES', '3');
  setMembers = members(6);
  profiles
    .mockImplementationOnce(asProfiles)
    .mockRejectedValueOnce(new Error('upstream unavailable'));
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 6,
  });
  expect(result).toMatchObject({ status: 'backoff', newRows: 2 });
  // The cursor stops after the stored batch, so the failed and unfetched ones are retried.
  expect(commits()).toEqual([[null, null, 'M01', 2]]);
  expect(persist).toHaveBeenCalledTimes(2);
  expect(profiles).toHaveBeenCalledTimes(2);
});
it('pauses on budget when a later fetch in the window runs out, keeping stored batches', async () => {
  vi.stubEnv('CATALOGUE_BATCH_SIZE', '2');
  vi.stubEnv('CATALOGUE_PIPELINE_BATCHES', '3');
  setMembers = members(6);
  profiles
    .mockImplementationOnce(asProfiles)
    .mockRejectedValueOnce(new WikipediaBudgetExceededError());
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 6,
  });
  expect(result).toMatchObject({ status: 'budget', newRows: 2 });
  expect(commits()).toEqual([[null, null, 'M01', 2]]);
});
it('waits for a fetch still in flight before ending a run that stops while saving', async () => {
  vi.stubEnv('CATALOGUE_BATCH_SIZE', '10');
  vi.stubEnv('CATALOGUE_PIPELINE_BATCHES', '2');
  setMembers = members(20);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  profiles
    // First batch: the quality service failed for most cards, so the run must stop.
    .mockImplementationOnce(async (titles: string[]) =>
      titles.map((title) => ({ ...({} as CardProfile), wikiTitle: title, degraded: ['quality'] })),
    )
    .mockImplementationOnce(async (titles: string[]) => {
      await gate;
      return asProfiles(titles);
    });
  const running = runScheduledCatalogueEnrichment({ client, profiles, persist, maxArticles: 20 });
  await vi.waitFor(() => expect(profiles).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 20));
  // The second fetch has not settled, so the database session must still be open.
  expect(end).not.toHaveBeenCalled();
  release();
  const result = await running;
  expect(result).toMatchObject({ status: 'backoff', stoppedReason: 'quality-service', newRows: 0 });
  expect(end).toHaveBeenCalledTimes(1);
  expect(persist).not.toHaveBeenCalled();
  expect(commits()).toHaveLength(0);
});
it('does not overlap batches on the Vercel path by default', async () => {
  setMembers = members(30);
  profiles.mockImplementation(asProfiles);
  await runScheduledCatalogueEnrichment({ client, profiles, persist, maxArticles: 30 });
  // 20-article batches, selected and reserved one at a time.
  expect(profiles.mock.calls.map(([titles]) => titles.length)).toEqual([20, 10]);
  expect(daily).toBe(30);
});
it('saves several cards of a batch at once when asked to', async () => {
  vi.stubEnv('CATALOGUE_BATCH_SIZE', '6');
  vi.stubEnv('CATALOGUE_PERSIST_CONCURRENCY', '3');
  setMembers = members(6);
  profiles.mockImplementation(asProfiles);
  let running = 0;
  let peak = 0;
  persist.mockImplementation(async (profile: CardProfile) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running -= 1;
    return { id: profile.wikiTitle, wikiTitle: profile.wikiTitle, isSensitive: false };
  });
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 6,
  });
  expect(peak).toBe(3);
  expect(result).toMatchObject({ newRows: 6, attempted: 6 });
  // Started in batch order, committed once with the batch's own cursor.
  expect(persist.mock.calls.map(([profile]) => profile.wikiTitle)).toEqual(members(6));
  expect(commits()).toEqual([[null, null, 'M05', 6]]);
});
it('retries a card whose save collided with another card being saved', async () => {
  setMembers = ['Second'];
  persist
    .mockRejectedValueOnce(Object.assign(new Error('deadlock detected'), { code: 'P2034' }))
    .mockImplementation(async (profile: CardProfile) => ({
      id: profile.wikiTitle,
      wikiTitle: profile.wikiTitle,
      isSensitive: false,
    }));
  const result = await run();
  expect(persist).toHaveBeenCalledTimes(2);
  expect(result).toMatchObject({ newRows: 1 });
});
const tooSlow = () =>
  Object.assign(
    new Error(
      'Database error. Code: `57014`. Message: `canceling statement due to statement timeout`',
    ),
    { code: 'P2039' },
  );
it('saves a card again when the database took too long', async () => {
  setMembers = ['Second'];
  persist.mockRejectedValueOnce(tooSlow()).mockImplementation(async (profile: CardProfile) => ({
    id: profile.wikiTitle,
    wikiTitle: profile.wikiTitle,
    isSensitive: false,
  }));
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 1,
    slowSaveDelayMs: 1,
  });
  expect(persist).toHaveBeenCalledTimes(2);
  expect(result).toMatchObject({ newRows: 1 });
});
it('pauses for minutes, not an hour, when the database stays too slow', async () => {
  setMembers = ['Second'];
  persist.mockRejectedValue(tooSlow());
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 1,
    slowSaveDelayMs: 1,
  });
  expect(persist).toHaveBeenCalledTimes(4);
  expect(result).toMatchObject({ status: 'backoff', stoppedReason: 'database-slow', newRows: 0 });
  expect(Date.parse(result.retryAt!) - Date.now()).toBeLessThanOrEqual(CONNECTION_RETRY_MS);
  expect(canResumeSoon(result)).toBe(true);
  expect(canResumeSoon({ ...result, stoppedReason: 'quality-service' })).toBe(false);
});
it('starts again when the database refuses its first connection, and only then', async () => {
  const refused = new Error('too many connections for role "wikidecks_catalogue_worker"');
  const start = vi.fn().mockRejectedValueOnce(refused).mockResolvedValue('started');
  await expect(startWhenConnected(start, { waitMs: 0 })).resolves.toBe('started');
  expect(start).toHaveBeenCalledTimes(2);

  const never = vi.fn().mockRejectedValue(refused);
  await expect(startWhenConnected(never, { tries: 3, waitMs: 0 })).rejects.toBe(refused);
  expect(never).toHaveBeenCalledTimes(3);

  const broken = vi.fn().mockRejectedValue(new Error('permission denied for table cards'));
  await expect(startWhenConnected(broken, { waitMs: 0 })).rejects.toThrow('permission denied');
  expect(broken).toHaveBeenCalledTimes(1);
});
it('recognises concurrent write conflicts and nothing else', () => {
  expect(isConcurrentWriteConflict({ code: 'P2034' })).toBe(true);
  expect(isConcurrentWriteConflict({ code: 'P2002' })).toBe(true);
  expect(
    isConcurrentWriteConflict({
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '40P01' } } },
    }),
  ).toBe(true);
  expect(isConcurrentWriteConflict(new Error('deadlock detected'))).toBe(true);
  expect(isConcurrentWriteConflict({ code: '57014' })).toBe(false);
  expect(isConcurrentWriteConflict(new Error('permission denied for table cards'))).toBe(false);
  expect(isConcurrentWriteConflict(null)).toBe(false);
});
it('imports articles queued for the rotating themes before walking the index', async () => {
  setBackfillDone = true;
  themeQueue = ['Sooper Yooper'];
  const result = await run();
  expect(profiles).toHaveBeenCalledTimes(1);
  expect(profiles.mock.calls[0]![0]).toEqual(['Sooper Yooper']);
  expect(result.newRows).toBe(1);
  expect(themeQueue).toEqual([]);
});
it('queues the rotating themes once per run and keeps importing when that fails', async () => {
  setBackfillDone = true;
  const seedThemeImports = vi.fn(async () => {
    throw new Error('permission denied for table rotating_theme_import_queue');
  });
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 1,
    seedThemeImports,
  });
  expect(seedThemeImports).toHaveBeenCalledTimes(1);
  expect(result.newRows).toBe(1);
  expect(result.themeImports).toBeUndefined();
  errors.mockRestore();
});
it('reports what the rotating theme queue added', async () => {
  setBackfillDone = true;
  const queued = [{ slug: 'dinosaurs', queued: 120 }];
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 1,
    seedThemeImports: async () => queued,
  });
  expect(result.themeImports).toEqual(queued);
});
it('moves past incomplete cards whose summary never arrives instead of stopping on them', async () => {
  setBackfillDone = true;
  backfillDone = false;
  incomplete = Array.from({ length: 20 }, (_, n) => `Card ${String(n).padStart(2, '0')}`);
  const build = profiles.getMockImplementation()!;
  profiles.mockImplementation(async (titles: string[]) =>
    ((await build(titles)) as Array<{ wikiTitle: string }>).map((profile) =>
      Number(profile.wikiTitle.slice(5)) < 7
        ? { ...profile, extract: '', degraded: ['summary'] }
        : profile,
    ),
  );
  const result = await runScheduledCatalogueEnrichment({
    client,
    profiles,
    persist,
    maxArticles: 20,
  });
  expect(result.status).not.toBe('backoff');
  expect(persist).toHaveBeenCalledTimes(13);
});
