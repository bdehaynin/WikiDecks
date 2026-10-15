/**
 * app/api/guilds/vault/donate/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for vault donations: auth, amount validation and engine
 * outcome mapping. The engine is mocked - atomic debit/credit math lives in
 * `lib/server/guilds.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { donateToVault } from '@/lib/server/guilds';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/guilds', () => ({ donateToVault: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedDonate = vi.mocked(donateToVault);

function post(body?: unknown): Request {
  return new Request('http://localhost/api/guilds/vault/donate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/guilds/vault/donate', () => {
  it('requires sign-in and a positive whole-coin amount', async () => {
    expect((await POST(post({ amount: 100 }))).status).toBe(401);

    mockedUserId.mockResolvedValue('u-1');
    for (const bad of [{}, { amount: 0 }, { amount: -5 }, { amount: 1.5 }, { amount: '100' }]) {
      expect((await POST(post(bad))).status).toBe(400);
    }
    expect(mockedDonate).not.toHaveBeenCalled();
  });

  it('credits the vault at 200', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedDonate.mockResolvedValue({
      kind: 'ok',
      guildId: 'g-1',
      donated: 100,
      coins: 900,
      vault: 1100,
    });
    const res = await POST(post({ amount: 100 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ guildId: 'g-1', donated: 100, coins: 900, vault: 1100 });
    expect(mockedDonate).toHaveBeenCalledWith('u-1', 100);
  });

  it('maps guildless callers to 403 and empty pockets to 402', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedDonate.mockResolvedValue({ kind: 'not_member' });
    expect((await POST(post({ amount: 50 }))).status).toBe(403);
    mockedDonate.mockResolvedValue({ kind: 'insufficient' });
    const res = await POST(post({ amount: 50 }));
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual(expect.objectContaining({ code: 'INSUFFICIENT_FUNDS' }));
  });
});
