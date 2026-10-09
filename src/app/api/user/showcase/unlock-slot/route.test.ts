/**
 * app/api/user/showcase/unlock-slot/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for slot unlocks: auth, the 10-slot ceiling and the coin
 * gate (402 keeps a broke wallet broke).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { unlockShowcaseSlot } from '@/lib/server/showcase';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/showcase', () => ({ unlockShowcaseSlot: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedUnlock = vi.mocked(unlockShowcaseSlot);

const SHOWCASE = {
  slots: 6,
  maxSlots: 10,
  theme: 'default_slate',
  ownedThemes: ['default_slate'],
  cards: [],
  customized: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/user/showcase/unlock-slot', () => {
  it('requires sign-in', async () => {
    expect((await POST()).status).toBe(401);
  });

  it('409s a full frame', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUnlock.mockResolvedValue({ kind: 'maxed', max: 10 });
    expect((await POST()).status).toBe(409);
  });

  it('402s wallets short of the 1,000-coin price', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUnlock.mockResolvedValue({ kind: 'insufficient_funds', required: 1000, balance: 40 });
    const res = await POST();
    expect(res.status).toBe(402);
    expect((await res.json()) as { balance: number }).toEqual(
      expect.objectContaining({ required: 1000, balance: 40 }),
    );
  });

  it('widens the frame and reports the new balance', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUnlock.mockResolvedValue({ kind: 'ok', showcase: SHOWCASE, slots: 6, coins: 250 });
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ showcase: SHOWCASE, slots: 6, coins: 250 });
    expect(mockedUnlock).toHaveBeenCalledWith('u-1');
  });
});
