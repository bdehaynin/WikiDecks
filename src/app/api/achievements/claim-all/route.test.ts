/**
 * app/api/achievements/claim-all/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the batch claim: auth, empty batch and payout mapping.
 * Threshold truth lives in `lib/server/achievements.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { claimAllAchievements } from '@/lib/server/achievements';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/achievements', () => ({ claimAllAchievements: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedClaimAll = vi.mocked(claimAllAchievements);

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/achievements/claim-all', () => {
  it('requires sign-in', async () => {
    expect((await POST()).status).toBe(401);
    expect(mockedClaimAll).not.toHaveBeenCalled();
  });

  it('maps not_found to 401', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedClaimAll.mockResolvedValue({ kind: 'not_found' });
    expect((await POST()).status).toBe(401);
  });

  it('pays out the batch at 200', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedClaimAll.mockResolvedValue({
      kind: 'ok',
      claimed: ['WINS_5', 'WINS_10'],
      totalWB: 150,
      coins: 500,
    });
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ claimed: ['WINS_5', 'WINS_10'], totalWB: 150, coins: 500 });
  });

  it('returns an empty batch at 200 when nothing is claimable', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedClaimAll.mockResolvedValue({ kind: 'ok', claimed: [], totalWB: 0, coins: 350 });
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ claimed: [], totalWB: 0, coins: 350 });
  });
});
