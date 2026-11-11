/**
 * app/api/collection/favorite/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the star toggle: auth, validation and persistence in
 * both directions. Starring is what arms the favorite lock, so the write
 * must actually land - these tests pin the round-trip.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { favoriteCollectionCopy } from '@/lib/server/collection-tools';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/collection-tools', () => ({ favoriteCollectionCopy: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedUpdate = vi.mocked(favoriteCollectionCopy);

function post(body: unknown): Request {
  return new Request('http://localhost/api/collection/favorite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/collection/favorite', () => {
  it('requires sign-in and a boolean flag', async () => {
    expect((await POST(post({ userCardId: 'c-1', isFavorite: true }))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ userCardId: 'c-1' }))).status).toBe(400);
    expect((await POST(post({ userCardId: 'c-1', isFavorite: 'yes' }))).status).toBe(400);
    expect((await POST(post(null))).status).toBe(400);
    expect((await POST(post([]))).status).toBe(400);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('stars an owned copy (lock on)', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ kind: 'ok' });
    const res = await POST(post({ userCardId: 'c-1', isFavorite: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userCardId: 'c-1', isFavorite: true });
    expect(mockedUpdate).toHaveBeenCalledWith('u-1', 'c-1', true);
  });

  it('unstars an owned copy (lock off)', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ kind: 'ok' });
    const res = await POST(post({ userCardId: 'c-1', isFavorite: false }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userCardId: 'c-1', isFavorite: false });
  });

  it('404s copies the caller does not hold', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ kind: 'not_found' });
    expect((await POST(post({ userCardId: 'ghost', isFavorite: true }))).status).toBe(404);
  });

  it('returns a conflict instead of favoriting a committed copy', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ kind: 'locked' });
    const res = await POST(post({ userCardId: 'listed', isFavorite: true }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'COPY_LOCKED' });
  });
});
