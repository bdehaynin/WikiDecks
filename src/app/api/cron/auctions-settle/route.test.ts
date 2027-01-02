/**
 * app/api/cron/auctions-settle/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the settlement tick: fail-closed without a secret, bearer
 * guard when configured, and pass-through of the settled payload.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { settleDueAuctions } from '@/lib/server/auctions';
import { runDailyBotTick } from '@/lib/server/bots';
import { settleWeeklyPayouts } from '@/lib/server/weekly-payouts';
import { settleExpiredBattles } from '@/lib/server/wiki-battles';
import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/auctions', () => ({ settleDueAuctions: vi.fn() }));
vi.mock('@/lib/server/wiki-battles', () => ({
  settleExpiredBattles: vi.fn(async () => ({ closed: 0, failed: 0 })),
  settleIdleParties: vi.fn(async () => ({ closed: 0, failed: 0 })),
}));
vi.mock('@/lib/server/weekly-payouts', () => ({
  settleWeeklyPayouts: vi.fn(async () => ({ failed: false, result: {} })),
}));
vi.mock('@/lib/server/feedback', () => ({ forgetOldFeedback: vi.fn(async () => 0) }));
vi.mock('@/lib/server/reports', () => ({ forgetOldReports: vi.fn(async () => 0) }));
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
    mockedSettle.mockResolvedValue({ settled: [], failed: 0 });
    const res = await GET(tick('GET'));
    expect(res.status).toBe(503);
    expect(mockedSettle).not.toHaveBeenCalled();
  });

  it('demands the bearer secret when configured', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedSettle.mockResolvedValue({ settled: [], failed: 0 });

    expect((await GET(tick('GET'))).status).toBe(401);
    expect((await GET(tick('GET', 'wrong'))).status).toBe(401);
    expect(mockedSettle).not.toHaveBeenCalled();

    const res = await POST(tick('POST', 's3cret'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ settled: [], count: 0 });
    expect(mockedSettle).toHaveBeenCalledOnce();
  });

  it('closes battles past their clock too, and reports it when that fails', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedSettle.mockResolvedValue({ settled: [], failed: 0 });
    const battles = vi.mocked(settleExpiredBattles);
    battles
      .mockResolvedValueOnce({ closed: 50, failed: 0 })
      .mockResolvedValueOnce({ closed: 3, failed: 0 })
      .mockResolvedValueOnce({ closed: 0, failed: 0 });
    expect((await GET(tick('GET', 's3cret'))).status).toBe(200);
    expect(battles).toHaveBeenCalledTimes(3);
    // One that keeps failing is reported too.
    battles.mockResolvedValueOnce({ closed: 0, failed: 1 });
    expect((await GET(tick('GET', 's3cret'))).status).toBe(500);
    battles.mockRejectedValueOnce(new Error('database away'));
    vi.mocked(runDailyBotTick).mockClear();
    const res = await GET(tick('GET', 's3cret'));
    expect(res.status).toBe(500);
    expect((await res.json()).failures).toEqual(['battles']);
    // The steps after it still ran.
    expect(runDailyBotTick).toHaveBeenCalledOnce();
  });

  it('reports lots and prizes that failed, but not a lot that closed on a later try', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedSettle.mockResolvedValueOnce({ settled: [], failed: 1 });
    vi.mocked(settleWeeklyPayouts).mockResolvedValueOnce({ failed: true, result: {} } as never);
    const res = await GET(tick('GET', 's3cret'));
    expect(res.status).toBe(500);
    expect((await res.json()).failures).toEqual(['auctions', 'prizes']);
    mockedSettle
      .mockResolvedValueOnce({ settled: [{} as never], failed: 1 })
      .mockResolvedValueOnce({ settled: [], failed: 0 });
    expect((await GET(tick('GET', 's3cret'))).status).toBe(200);
  });

  it('goes on until no lot is due', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    const lots = (n: number) =>
      ({ settled: Array.from({ length: n }, () => ({})), failed: 0 }) as never;
    mockedSettle
      .mockResolvedValueOnce(lots(100))
      .mockResolvedValueOnce(lots(7))
      .mockResolvedValueOnce(lots(0));
    const res = await GET(tick('GET', 's3cret'));
    expect((await res.json()).count).toBe(107);
    expect(mockedSettle).toHaveBeenCalledTimes(3);
  });
});
