import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { Client } from 'pg';
vi.mock('./catalogue-source-index', () => ({ getActiveSourceIndex: vi.fn() }));
vi.mock('./source-index-import-guard', () => ({
  assertSourceIndexTarget: vi.fn(() => 'postgres://verified'),
}));
vi.mock('./catalogue-browse', () => ({ decodeBrowseChunk: vi.fn() }));
import { getActiveSourceIndex } from './catalogue-source-index';
import { decodeBrowseChunk } from './catalogue-browse';
import {
  runScheduledCatalogueEnrichment,
  DAILY_ENRICHMENT_LIMIT,
} from './scheduled-catalogue-enrichment';
import { assertSourceIndexTarget } from './source-index-import-guard';
import { WikimediaBatchError, WikimediaBatchBudgetError } from './catalogue-enrichment';
import { AUTOMATED_CATALOGUE_MAX_BYTES, hasCatalogueStorageHeadroom } from './catalogue-storage';

const snapshot = 'a'.repeat(32);
let bytes: number,
  locked: boolean,
  daily: number,
  retry: Date | null,
  cursor: string | null,
  known: number[],
  failCommit: boolean;
const query = vi.fn();
const end = vi.fn(async () => {});
const client = { connect: vi.fn(async () => {}), query, end } as unknown as Client;
const enrich = vi.fn();
function run() {
  return runScheduledCatalogueEnrichment({ client, wikipedia: { enrich }, maxArticles: 1 });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(assertSourceIndexTarget).mockReturnValue('postgres://verified');
  vi.stubEnv('WIKIDECKS_EXPECTED_PREVIEW_DATABASE_HOST', 'verified');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('CATALOGUE_ENRICHMENT_ENABLED', 'true');
  bytes = 400 * 1024 ** 2;
  locked = true;
  daily = 0;
  retry = null;
  cursor = null;
  known = [];
  failCommit = false;
  vi.mocked(getActiveSourceIndex).mockResolvedValue({ id: snapshot } as never);
  vi.mocked(decodeBrowseChunk).mockReturnValue([
    ['001', 1, 'First', 100, 1000],
    ['002', 2, 'Second', 200, 1000],
  ]);
  enrich.mockImplementation(async (rows) => ({
    previews: rows.map((row: { pageId: number; wikiTitle: string }) => ({
      ...row,
      snippet: 'Description',
      imageUrl: null,
      isSensitive: false,
      artworkChecked: true,
      revisionId: 10,
    })),
    unavailable: 0,
    artworkPending: 0,
  }));
  query.mockImplementation(async (sql: string, args: unknown[] = []) => {
    if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked }], rowCount: 1 };
    if (sql.startsWith('SELECT c.branch_key'))
      return { rows: [{ branch_key: 'vercel-preview', status: 'ready' }], rowCount: 1 };
    if (sql.startsWith('SELECT tier_position'))
      return {
        rows: [{ tier_position: 0, cursor_key: cursor, daily_attempted: daily, retry_at: retry }],
        rowCount: 1,
      };
    if (sql.startsWith('SELECT CASE WHEN daily_date'))
      return { rows: [{ daily_attempted: daily }], rowCount: 1 };
    if (sql.includes('pg_database_size')) return { rows: [{ bytes }], rowCount: 1 };
    if (sql.startsWith('SELECT * FROM catalogue_browse_chunks')) return { rows: [{}], rowCount: 1 };
    if (sql.startsWith('SELECT page_id FROM'))
      return { rows: known.map((page_id) => ({ page_id })), rowCount: known.length };
    if (sql.includes('RETURNING daily_attempted')) {
      daily += Number(args[1]);
      return { rows: [{ daily_attempted: daily }], rowCount: 1 };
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
  expect(hasCatalogueStorageHeadroom(AUTOMATED_CATALOGUE_MAX_BYTES - 20 * 32768)).toBe(false);
  expect(hasCatalogueStorageHeadroom(400 * 1024 ** 2)).toBe(true);
});
it('prevents overlap with the manual importer and closes the direct connection', async () => {
  locked = false;
  expect((await run()).status).toBe('busy');
  expect(enrich).not.toHaveBeenCalled();
  expect(end).toHaveBeenCalled();
});
it('stops before requesting metadata when gameplay storage needs protection', async () => {
  bytes = AUTOMATED_CATALOGUE_MAX_BYTES;
  expect((await run()).status).toBe('storage-paused');
  expect(enrich).not.toHaveBeenCalled();
  expect(daily).toBe(0);
});
it('honors persisted backoff and daily quotas across invocations', async () => {
  retry = new Date(Date.now() + 86400000);
  expect((await run()).status).toBe('backoff');
  retry = null;
  daily = DAILY_ENRICHMENT_LIMIT;
  expect((await run()).status).toBe('daily-limit');
  expect(enrich).not.toHaveBeenCalled();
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
  expect(enrich).not.toHaveBeenCalled();
});
it('reserves quota before HTTP and atomically commits metadata with its cursor', async () => {
  const result = await run();
  expect(result).toMatchObject({ newRows: 1, attempted: 1, status: 'budget' });
  expect(enrich).toHaveBeenCalledWith([{ pageId: 2, wikiTitle: 'Second' }]);
  const statements = query.mock.calls.map(([sql]) => String(sql));
  expect(statements.indexOf('BEGIN')).toBeLessThan(
    statements.findIndex((sql) => sql.startsWith('INSERT INTO catalogue_article_previews')),
  );
  const update = query.mock.calls.find(([sql]) => String(sql).includes('processed=processed+'));
  expect(update?.[1]?.slice(0, 4)).toEqual([snapshot, 0, '002', 1]);
  expect(statements.indexOf('COMMIT')).toBeGreaterThan(statements.indexOf(String(update?.[0])));
  expect(daily).toBe(1);
});
it('resumes strictly after the persisted cursor instead of repeating completed articles', async () => {
  cursor = '002';
  await run();
  expect(enrich).toHaveBeenCalledWith([{ pageId: 1, wikiTitle: 'First' }]);
});
it('persists upstream cooldown without advancing a failed batch', async () => {
  enrich.mockRejectedValue(new WikimediaBatchError('backoff', 429, Date.now() + 86400000));
  expect((await run()).status).toBe('backoff');
  expect(daily).toBe(1);
  expect(query.mock.calls.some(([sql]) => String(sql).includes('processed=processed+'))).toBe(
    false,
  );
});
it('yields at HTTP/time budgets without committing incomplete screening', async () => {
  enrich.mockRejectedValue(new WikimediaBatchBudgetError('budget', 0));
  expect((await run()).status).toBe('budget');
  expect(
    query.mock.calls.some(([sql]) =>
      String(sql).startsWith('INSERT INTO catalogue_article_previews'),
    ),
  ).toBe(false);
});
it('rolls back a failed write without advancing the durable cursor', async () => {
  failCommit = true;
  await expect(run()).rejects.toThrow('Write failed');
  expect(query).toHaveBeenCalledWith('ROLLBACK');
  expect(query.mock.calls.some(([sql]) => String(sql).includes('processed=processed+'))).toBe(
    false,
  );
  expect(end).toHaveBeenCalled();
});
it('checks storage again after HTTP, accounting for concurrent gameplay growth', async () => {
  enrich.mockImplementation(async () => {
    bytes = AUTOMATED_CATALOGUE_MAX_BYTES;
    return { previews: [], unavailable: 1, artworkPending: 0 };
  });
  expect((await run()).status).toBe('storage-paused');
  expect(query.mock.calls.some(([sql]) => String(sql).includes('processed=processed+'))).toBe(
    false,
  );
});
