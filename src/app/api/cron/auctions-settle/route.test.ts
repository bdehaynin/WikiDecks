/**
 * app/api/cron/auctions-settle/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the settlement tick: fail-closed without a secret, bearer
 * guard when configured, and pass-through of the settled payload.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { settleDueAuctions } from '@/lib/server/auctions';
import { GET, POST } from './route';

vi.mock('@/lib/server/auctions', () => ({ settleDueAuctions: vi.fn() }));
vi.mock('@/lib/server/bots', () => ({ runDailyBotTick: vi.fn(async () => null) }));

const mockedSettle = vi.mocked(settleDueAuctions);

function tick(method: 'GET' | 'POST', secret?: string): Request {
  const headers: Record<string, string> = {};
  if (secret !== undefined) headers.authorization = `Bearer ${secret}`;
  return new Request('http://localhost/api/cron/auctions-settle', { method, headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CRON_SECRET', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/cron/auctions-settle', () => {
  it('halts with 503 when no secret is configured', async () => {
    mockedSettle.mockResolvedValue({ settled: [] });
    const res = await GET(tick('GET'));
    expect(res.status).toBe(503);
    expect(mockedSettle).not.toHaveBeenCalled();
  });

  it('demands the bearer secret when configured', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedSettle.mockResolvedValue({ settled: [] });

    expect((await GET(tick('GET'))).status).toBe(401);
    expect((await GET(tick('GET', 'wrong'))).status).toBe(401);
    expect(mockedSettle).not.toHaveBeenCalled();

    const res = await POST(tick('POST', 's3cret'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ settled: [], count: 0 });
    expect(mockedSettle).toHaveBeenCalledOnce();
  });

  it('goes on until no lot is due', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    const lots = (n: number) => ({ settled: Array.from({ length: n }, () => ({})) }) as never;
    mockedSettle
      .mockResolvedValueOnce(lots(100))
      .mockResolvedValueOnce(lots(7))
      .mockResolvedValueOnce(lots(0));
    const res = await GET(tick('GET', 's3cret'));
    expect((await res.json()).count).toBe(107);
    expect(mockedSettle).toHaveBeenCalledTimes(3);
  });
});
