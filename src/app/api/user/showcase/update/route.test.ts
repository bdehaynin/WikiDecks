/**
 * app/api/user/showcase/update/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for showcase curation: auth, pick/theme validation and the
 * server-gate mapping (too many → 400, unowned → 403, broke → 402).
 *
 * Persistence (`lib/server/showcase`) is mocked - slot math and the guarded
 * coin spends live behind a database; parsing and status mapping are what
 * this pins.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { updateShowcase } from '@/lib/server/showcase';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/showcase', () => ({ updateShowcase: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedUpdate = vi.mocked(updateShowcase);

const SHOWCASE = {
  slots: 5,
  maxSlots: 10,
  theme: 'default_slate',
  ownedThemes: ['default_slate'],
  cards: [],
  customized: false,
};

function post(body: unknown): Request {
  return new Request('http://localhost/api/user/showcase/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/user/showcase/update', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ cardIds: [] }))).status).toBe(401);
  });

  it('rejects malformed picks and unknown themes', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ cardIds: 'a' }))).status).toBe(400);
    expect((await POST(post({ cardIds: ['a', 'a'] }))).status).toBe(400);
    expect((await POST(post({ themeId: 'midnight' }))).status).toBe(400);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('400s picks beyond the unlocked slots', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ kind: 'too_many', max: 5 });
    const res = await POST(post({ cardIds: ['a', 'b', 'c', 'd', 'e', 'f'] }));
    expect(res.status).toBe(400);
    expect((await res.json()) as { max: number }).toEqual(expect.objectContaining({ max: 5 }));
  });

  it('403s copies the caller does not hold', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ kind: 'not_owned' });
    expect((await POST(post({ cardIds: ['ghost'] }))).status).toBe(403);
  });

  it('402s locked themes the wallet cannot cover', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ kind: 'insufficient_funds', required: 5000, balance: 10 });
    const res = await POST(post({ themeId: 'golden_legacy' }));
    expect(res.status).toBe(402);
    expect((await res.json()) as { required: number }).toEqual(
      expect.objectContaining({ required: 5000 }),
    );
  });

  it('saves picks and themes, reporting wallet and purchases', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({
      kind: 'ok',
      showcase: SHOWCASE,
      coins: 900,
      purchasedTheme: null,
    });
    const res = await POST(post({ cardIds: ['c-1'], themeId: 'default_slate' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ showcase: SHOWCASE, coins: 900, purchasedTheme: null });
    expect(mockedUpdate).toHaveBeenCalledWith('u-1', ['c-1'], 'default_slate');
  });
});
