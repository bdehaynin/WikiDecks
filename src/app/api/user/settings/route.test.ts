/**
 * app/api/user/settings/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for account preferences: auth, boolean validation and
 * read/write round-trips.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET, POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: vi.fn(), update: vi.fn() } } }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedFind = vi.mocked(prisma.user.findUnique);
const mockedUpdate = vi.mocked(prisma.user.update);

function post(body: unknown): Request {
  return new Request('http://localhost/api/user/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('GET /api/user/settings', () => {
  it('requires sign-in', async () => {
    expect((await GET()).status).toBe(401);
  });

  it('returns the stored blur switch', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedFind.mockResolvedValue({ blurArtwork: true, soundEnabled: false } as never);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      settings: { blurArtwork: true, blockedWords: [], soundEnabled: false },
    });
  });
});

describe('POST /api/user/settings', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ blurArtwork: true }))).status).toBe(401);
  });

  it('rejects non-boolean switches', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ blurArtwork: 'on' }))).status).toBe(400);
    expect((await POST(post({ soundEnabled: 'off' }))).status).toBe(400);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('persists the account sound preference', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ blurArtwork: true, soundEnabled: false } as never);
    const res = await POST(post({ soundEnabled: false }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      settings: { blurArtwork: true, blockedWords: [], soundEnabled: false },
    });
    expect(mockedUpdate).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { soundEnabled: false },
      select: {
        blurArtwork: true,
        blockedWords: true,
        soundEnabled: true,
        allowStrangerMessages: true,
        allowStrangerChallenges: true,
        allowStrangerTrades: true,
        emailOutbid: true,
        emailSold: true,
        emailStreak: true,
        emailFreePack: true,
      },
    });
  });

  it('persists the switch and echoes it back', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ blurArtwork: true, soundEnabled: true } as never);
    const res = await POST(post({ blurArtwork: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      settings: { blurArtwork: true, blockedWords: [], soundEnabled: true },
    });
    expect(mockedUpdate).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { blurArtwork: true },
      select: {
        blurArtwork: true,
        blockedWords: true,
        soundEnabled: true,
        allowStrangerMessages: true,
        allowStrangerChallenges: true,
        allowStrangerTrades: true,
        emailOutbid: true,
        emailSold: true,
        emailStreak: true,
        emailFreePack: true,
      },
    });
  });
});
