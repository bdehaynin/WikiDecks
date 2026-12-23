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
import { settleContestWeek } from '@/lib/server/contests';
import { settlePlayerWeek } from '@/lib/server/player-weekly';
import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/close-due', () => ({
  closeEverythingDue: vi.fn(async () => ({ settled: [], failures: [] })),
}));
vi.mock('@/lib/server/guild-weekly', () => ({ settleGuildWeek: vi.fn() }));
vi.mock('@/lib/server/player-weekly', () => ({ settlePlayerWeek: vi.fn() }));
vi.mock('@/lib/server/contests', () => ({ settleContestWeek: vi.fn() }));

const mockedReset = vi.mocked(settleGuildWeek);
const mockedPlayers = vi.mocked(settlePlayerWeek);
const mockedContest = vi.mocked(settleContestWeek);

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
  mockedPlayers.mockResolvedValue({
    alreadySettled: false,
    week: '2026-10-05',
    participants: 3,
    coins: 650,
  });
  mockedContest.mockResolvedValue({
    alreadySettled: false,
    week: '2026-10-05',
    theme: 'science-technology',
    participants: 2,
    coins: 800,
    proPacks: 1,
  });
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
    expect(await res.json()).toEqual(
      expect.objectContaining({
        week: '2026-10-05',
        players: expect.objectContaining({ participants: 3, coins: 650 }),
        contest: expect.objectContaining({ participants: 2, proPacks: 1 }),
      }),
    );
    expect(mockedPlayers).toHaveBeenCalledOnce();
    expect(mockedContest).toHaveBeenCalledOnce();
  });

  it('keeps the settled boards when the contest payout fails', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    mockedReset.mockResolvedValue(SETTLED);
    mockedContest.mockRejectedValue(new Error('boom'));
    const res = await GET(tick('GET', 's3cret'));
    // 500, so the failed run shows in the logs; the daily job retries it.
    expect(res.status).toBe(500);
    const body = (await res.json()) as { players: unknown; contest: { error: string } };
    expect(body.players).toBeTruthy();
    expect(body.contest.error).toBeTruthy();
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
