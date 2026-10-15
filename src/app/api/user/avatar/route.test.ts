/**
 * app/api/user/avatar/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for card profile pictures: auth, focal range limits and the
 * ownership-gate mapping (unknown article → 404, unowned article → 403).
 *
 * The persistence layer (`lib/server/avatar`) is mocked - the gate decision
 * itself is a pure helper covered in `lib/avatar.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { getUserAvatar, removeUserAvatar, setUserAvatar } from '@/lib/server/avatar';
import { GET, POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/avatar', () => ({
  getUserAvatar: vi.fn(),
  setUserAvatar: vi.fn(),
  removeUserAvatar: vi.fn(),
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedGet = vi.mocked(getUserAvatar);
const mockedSet = vi.mocked(setUserAvatar);
const mockedRemove = vi.mocked(removeUserAvatar);

const AVATAR = {
  cardId: 'card-1',
  displayTitle: 'Ada Lovelace',
  imageUrl: 'https://example.com/ada.jpg',
  focalX: 32,
  focalY: 70,
};

function post(body: unknown): Request {
  return new Request('http://localhost/api/user/avatar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('GET /api/user/avatar', () => {
  it('requires sign-in', async () => {
    expect((await GET()).status).toBe(401);
  });

  it('returns the saved photo with its frame', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedGet.mockResolvedValue({ avatar: AVATAR });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ avatar: AVATAR });
  });
});

describe('POST /api/user/avatar', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ cardId: 'card-1' }))).status).toBe(401);
  });

  it('rejects missing cards and out-of-range focal coordinates', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
    expect((await POST(post({ cardId: 'card-1', focalX: -1, focalY: 50 }))).status).toBe(400);
    expect((await POST(post({ cardId: 'card-1', focalX: 50, focalY: 101 }))).status).toBe(400);
    expect((await POST(post({ cardId: 'card-1', focalX: 12.5, focalY: 50 }))).status).toBe(400);
    expect(mockedSet).not.toHaveBeenCalled();
  });

  it('404s unknown articles', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedSet.mockResolvedValue({ kind: 'card_not_found' });
    expect((await POST(post({ cardId: 'nope' }))).status).toBe(404);
  });

  it('403s articles the caller owns no copy of', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedSet.mockResolvedValue({ kind: 'not_owned' });
    const res = await POST(post({ cardId: 'card-1', focalX: 32, focalY: 50 }));
    expect(res.status).toBe(403);
    expect((await res.json()) as { error: string }).toEqual({
      error: 'You can only feature cards you own.',
    });
  });

  it('saves an owned article with its frame', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedSet.mockResolvedValue({ kind: 'ok', avatar: AVATAR });
    const res = await POST(post({ cardId: 'card-1', focalX: 32, focalY: 70 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ avatar: AVATAR });
    expect(mockedSet).toHaveBeenCalledWith('u-1', 'card-1', 32, 70);
  });

  it('clears the photo without touching ownership', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedRemove.mockResolvedValue({ kind: 'ok', avatar: null });
    const res = await POST(post({ removeAvatar: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ avatar: null });
    expect(mockedSet).not.toHaveBeenCalled();
  });
});
