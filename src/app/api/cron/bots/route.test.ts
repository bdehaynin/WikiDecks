/**
 * app/api/cron/bots/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the bots' timer: fail-closed without a secret, either
 * secret accepted, nothing run while bots are off, and a failed daily round
 * not stopping the market activity.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { botsEnabled, runBotActivity, runDailyBotTick } from '@/lib/server/bots';
import { GET, POST } from './route';

vi.mock('@/lib/server/bots', () => ({
  botsEnabled: vi.fn(() => true),
  runDailyBotTick: vi.fn(async () => ({ skipped: 'already_ran' })),
  runBotActivity: vi.fn(async () => ({ skipped: null, created: 0, listed: 2 })),
}));

const mockedEnabled = vi.mocked(botsEnabled);
const mockedDaily = vi.mocked(runDailyBotTick);
const mockedActivity = vi.mocked(runBotActivity);

function tick(method: 'GET' | 'POST', secret?: string): Request {
  const headers: Record<string, string> = {};
  if (secret !== undefined) headers.authorization = `Bearer ${secret}`;
  return new Request('http://localhost/api/cron/bots', { method, headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedEnabled.mockReturnValue(true);
  vi.stubEnv('CRON_SECRET', '');
  vi.stubEnv('BOTS_TICK_SECRET', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/api/cron/bots', () => {
  it('halts with 503 when no secret is configured', async () => {
    const res = await GET(tick('GET', 'anything'));
    expect(res.status).toBe(503);
    expect(mockedActivity).not.toHaveBeenCalled();
  });

  it('refuses a missing or wrong secret', async () => {
    vi.stubEnv('BOTS_TICK_SECRET', 'bots-only');
    expect((await GET(tick('GET'))).status).toBe(401);
    expect((await GET(tick('GET', 'wrong'))).status).toBe(401);
    expect(mockedActivity).not.toHaveBeenCalled();
  });

  it('accepts the bot-only secret or the cron secret', async () => {
    vi.stubEnv('BOTS_TICK_SECRET', 'bots-only');
    vi.stubEnv('CRON_SECRET', 'cron');
    const first = await GET(tick('GET', 'bots-only'));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      daily: { skipped: 'already_ran' },
      activity: { skipped: null, created: 0, listed: 2 },
    });
    expect((await POST(tick('POST', 'cron'))).status).toBe(200);
    expect(mockedActivity).toHaveBeenCalledTimes(2);
  });

  it('does nothing while bots are off', async () => {
    vi.stubEnv('CRON_SECRET', 'cron');
    mockedEnabled.mockReturnValue(false);
    const res = await GET(tick('GET', 'cron'));
    expect(await res.json()).toEqual({ skipped: 'disabled' });
    expect(mockedDaily).not.toHaveBeenCalled();
    expect(mockedActivity).not.toHaveBeenCalled();
  });

  it('still runs the market activity when the daily round fails', async () => {
    vi.stubEnv('CRON_SECRET', 'cron');
    mockedDaily.mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await GET(tick('GET', 'cron'));
    expect(res.status).toBe(200);
    expect(mockedActivity).toHaveBeenCalledOnce();
  });
});
