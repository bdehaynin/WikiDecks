/** What the collection's tools refuse before any copy is touched. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import {
  bulkCollectionAction,
  favoriteCollectionPile,
  manageCollectionTag,
  TagActionError,
} from '@/lib/server/collection-tools';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/collection-tools', () => ({
  bulkCollectionAction: vi.fn(async () => ({ changed: 1 })),
  favoriteCollectionPile: vi.fn(async () => ({ changed: 2 })),
  manageCollectionTag: vi.fn(async () => ({ ok: true })),
  TagActionError: class extends Error {},
}));

const manage = (body: unknown) =>
  POST(
    new Request('http://localhost/api/collection/manage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('u-1');
});

describe('POST /api/collection/manage', () => {
  it('requires sign-in', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await manage({ action: 'discard', ids: ['c-1'] })).status).toBe(401);
    expect(bulkCollectionAction).not.toHaveBeenCalled();
  });

  it.each([
    [[]],
    [{ action: 'discard' }],
    [{ action: 'discard', ids: [] }],
    [{ action: 'discard', ids: 'c-1' }],
    [{ action: 'discard', ids: ['c-1', ''] }],
    [{ action: 'discard', ids: ['c-1', 7] }],
    [{ action: 'discard', ids: ['x'.repeat(201)] }],
    [{ action: 'discard', ids: Array.from({ length: 501 }, (_, i) => `c-${i}`) }],
    [{ action: 'sell-everything', ids: ['c-1'] }],
    [{ action: 'add-tag', ids: ['c-1'], tag: '  ' }],
    [{ scope: 'tag', action: 'discard', name: 'A' }],
    [{ scope: 'pile', cardId: '', isShiny: false, isFavorite: true }],
    [{ scope: 'pile', cardId: 'card-1', isShiny: 'no', isFavorite: true }],
  ])('refuses an unclear request (%#)', async (body) => {
    expect((await manage(body)).status).toBe(400);
    expect(bulkCollectionAction).not.toHaveBeenCalled();
    expect(favoriteCollectionPile).not.toHaveBeenCalled();
    expect(manageCollectionTag).not.toHaveBeenCalled();
  });

  it('counts a copy named twice once, and only acts for the player signed in', async () => {
    const body = { action: 'discard', ids: ['c-1', 'c-2', 'c-1'], userId: 'somebody-else' };
    expect((await manage(body)).status).toBe(200);
    expect(bulkCollectionAction).toHaveBeenCalledWith('u-1', ['c-1', 'c-2'], 'discard', undefined);
  });

  it('says why a tag is refused, and hides what went wrong inside', async () => {
    vi.mocked(manageCollectionTag).mockRejectedValueOnce(
      new TagActionError('You already have that tag.'),
    );
    const refused = await manage({ scope: 'tag', action: 'create', name: 'Cats' });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: 'You already have that tag.' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(bulkCollectionAction).mockRejectedValueOnce(new Error('secret detail'));
    const broken = await manage({ action: 'favorite', ids: ['c-1'] });
    expect(broken.status).toBe(500);
    expect(await broken.json()).toEqual({ error: 'Could not update the collection.' });
  });
});
