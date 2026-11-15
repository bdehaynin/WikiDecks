import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/lib/server/scheduled-catalogue-enrichment', () => ({
  runScheduledCatalogueEnrichment: vi.fn(),
}));
import { runScheduledCatalogueEnrichment } from '@/lib/server/scheduled-catalogue-enrichment';
import { GET } from './route';
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CRON_SECRET', '');
});
afterEach(() => vi.unstubAllEnvs());
const request = (key?: string) =>
  new Request('https://wiki-decks.com/api/cron/catalogue-enrich', {
    headers: key ? { authorization: `Bearer ${key}` } : {},
  });
it('fails closed before any database or Wikimedia operation', async () => {
  expect((await GET(request())).status).toBe(503);
  vi.stubEnv('CRON_SECRET', 'configured');
  expect((await GET(request())).status).toBe(401);
  expect((await GET(request('wrong'))).status).toBe(401);
  expect(runScheduledCatalogueEnrichment).not.toHaveBeenCalled();
});
it('runs the bounded worker only for the authenticated scheduler', async () => {
  vi.stubEnv('CRON_SECRET', 'configured');
  vi.mocked(runScheduledCatalogueEnrichment).mockResolvedValue({
    status: 'storage-paused',
    newRows: 0,
    attempted: 0,
    unavailable: 0,
    updatedRows: 0,
    catalogueBytes: 734003200,
  });
  const response = await GET(request('configured'));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect((await response.json()).status).toBe('storage-paused');
});
