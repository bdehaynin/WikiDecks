/**
 * app/api/cron/guild-monthly-reset/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the seasonal settlement tick: idempotent payloads and the
 * `CRON_SECRET` bearer guard. The engine is mocked - payout math and the
 * once-per-month ledger live in `lib/server/guilds.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { settleGuildWeek } from '@/lib/server/guild-weekly';
import { closeEverythingDue } from '@/lib/server/close-due';
import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/close-due', () => ({
  closeEverythingDue: vi.fn(async () => ({ settled: [], failures: [] })),
}));
vi.mock('@/lib/server/guild-weekly', () => ({
  settleGuildWeek: vi.fn(),
  lastWeekWinners: vi.fn(async () => []),
}));

const mockedReset = vi.mocked(settleGuildWeek);

const SETTLED = {
  week: '2026-10-05',
  payouts: [{ guildId: 'g-1', name: 'Lore Keepers', place: 1, coins: 5000 }],
  guildsZeroed: 4,
  alreadySettled: false,
};

function tick(method: 'GET' | 'POST', secret?: string): Request {
  const headers: Record<string, string> = {};
  if (secret !== undefined) headers.authorization = `Bearer ${secret}`;
  return new Request('http://localhost/api/cron/guild-monthly-reset', { method, headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CRON_SECRET', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/cron/guild-monthly-reset', () => {
  it('halts with 503 when no secret is configured', async () => {
    mockedReset.mockResolvedValue(SETTLED);
    const res = await GET(tick('GET'));
    expect(res.status).toBe(503);
    expect(mockedReset).not.toHaveBeenCalled();
  });

  it('closes the lots and battles of Sunday night before it pays the week', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedReset.mockResolvedValue(SETTLED as never);
    await GET(tick('GET', 's3cret'));
    expect(vi.mocked(closeEverythingDue).mock.invocationCallOrder[0]).toBeLessThan(
      mockedReset.mock.invocationCallOrder[0]!,
    );
  });

  it('accepts POST ticks too', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedReset.mockResolvedValue(SETTLED);
    expect((await POST(tick('POST', 's3cret'))).status).toBe(200);
  });

  it('demands the bearer secret when configured', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedReset.mockResolvedValue(SETTLED);

    expect((await GET(tick('GET'))).status).toBe(401);
    expect((await GET(tick('GET', 'wrong'))).status).toBe(401);
    expect(mockedReset).not.toHaveBeenCalled();

    const res = await GET(tick('GET', 's3cret'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(expect.objectContaining({ week: '2026-10-05' }));
  });

  it('answers 500 when the payout fails, for the daily job to retry', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedReset.mockRejectedValue(new Error('boom'));
    expect((await GET(tick('GET', 's3cret'))).status).toBe(500);
  });

  it('replays settled months instead of paying twice', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedReset.mockResolvedValue({ ...SETTLED, alreadySettled: true });
    const body = (await (await GET(tick('GET', 's3cret'))).json()) as {
      alreadySettled: boolean;
    };
    expect(body.alreadySettled).toBe(true);
  });
});
