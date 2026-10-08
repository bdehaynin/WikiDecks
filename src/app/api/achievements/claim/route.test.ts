/**
 * app/api/achievements/claim/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for WikiBidous claims: auth, validation and every engine
 * outcome mapped to its status. The engine itself is mocked — threshold
 * truth lives in `lib/server/achievements.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { claimAchievement } from '@/lib/server/achievements';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/achievements', () => ({ claimAchievement: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedClaim = vi.mocked(claimAchievement);

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

function post(body?: unknown): Request {
  return new Request('http://localhost/api/achievements/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('POST /api/achievements/claim', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ code: 'WINS_5' }))).status).toBe(401);
    expect(mockedClaim).not.toHaveBeenCalled();
  });

  it('requires a code', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
  });

  it('pays out at 201', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedClaim.mockResolvedValue({ kind: 'ok', code: 'WINS_5', rewardWB: 50, coins: 350 });
    const res = await POST(post({ code: 'WINS_5' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ code: 'WINS_5', rewardWB: 50, coins: 350 });
  });

  it.each([
    ['unknown_code', 404],
    ['not_claimable', 400],
    ['not_found', 401],
    ['not_earned', 409],
    ['already_claimed', 409],
  ])('maps %s to %i', async (kind, status) => {
    mockedUserId.mockResolvedValue('u-1');
    mockedClaim.mockResolvedValue({ kind } as Awaited<ReturnType<typeof claimAchievement>>);
    expect((await POST(post({ code: 'WINS_5' }))).status).toBe(status);
  });
});
