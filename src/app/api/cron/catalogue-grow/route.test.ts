/**
 * app/api/cron/catalogue-grow/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests: fail-closed without a secret, bearer guard when configured,
 * `target` clamping, and pass-through of the growth result.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { growCatalogue } from '@/lib/server/catalogue-growth';
import { GET, POST } from './route';

vi.mock('@/lib/server/catalogue-growth', () => ({ growCatalogue: vi.fn() }));

const mockedGrow = vi.mocked(growCatalogue);

function tick(method: 'GET' | 'POST', options: { secret?: string; target?: string } = {}): Request {
  const headers: Record<string, string> = {};
  if (options.secret !== undefined) headers.authorization = `Bearer ${options.secret}`;
  const url = new URL('http://localhost/api/cron/catalogue-grow');
  if (options.target !== undefined) url.searchParams.set('target', options.target);
  return new Request(url, { method, headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CRON_SECRET', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/cron/catalogue-grow', () => {
  it('halts with 503 when no secret is configured', async () => {
    mockedGrow.mockResolvedValue({ attempted: 0, created: 0, durationMs: 0 });
    const res = await GET(tick('GET'));
    expect(res.status).toBe(503);
    expect(mockedGrow).not.toHaveBeenCalled();
  });

  it('demands the bearer secret when configured', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedGrow.mockResolvedValue({ attempted: 0, created: 0, durationMs: 0 });

    expect((await GET(tick('GET'))).status).toBe(401);
    expect((await GET(tick('GET', { secret: 'wrong' }))).status).toBe(401);
    expect(mockedGrow).not.toHaveBeenCalled();
  });

  it('defaults the target, clamps an oversized one, and returns the result', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedGrow.mockResolvedValue({ attempted: 120, created: 97, durationMs: 54_321 });

    const res = await GET(tick('GET', { secret: 's3cret' }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ attempted: 120, created: 97, durationMs: 54_321 });
    expect(mockedGrow).toHaveBeenCalledWith(400, 270_000);

    mockedGrow.mockClear();
    await POST(tick('POST', { secret: 's3cret', target: '5000' }));
    expect(mockedGrow).toHaveBeenCalledWith(1000, 270_000);

    mockedGrow.mockClear();
    await POST(tick('POST', { secret: 's3cret', target: 'not-a-number' }));
    expect(mockedGrow).toHaveBeenCalledWith(400, 270_000);
  });

  it('reports 500 when growth throws', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedGrow.mockRejectedValue(new Error('upstream down'));

    const res = await GET(tick('GET', { secret: 's3cret' }));
    expect(res.status).toBe(500);
  });
});
