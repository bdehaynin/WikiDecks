import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  cardFind: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.session }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    card: { findUnique: mocks.cardFind },
    profileWishlist: { findUnique: mocks.find, updateMany: mocks.update },
  },
}));
import { GET, PATCH } from './route';
const patch = (body: unknown) =>
  PATCH(
    new Request('https://wiki-decks.com/api/wishlist/status', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  );
beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue('owner');
  mocks.cardFind.mockResolvedValue({ wikiTitle: 'Card title' });
  mocks.update.mockResolvedValue({ count: 1 });
});
describe('wishlist membership and notifications', () => {
  it('reads only the current user membership and saved preference', async () => {
    mocks.find.mockResolvedValue({ cardId: 'card', notify: false });
    const response = await GET(
      new Request('https://wiki-decks.com/api/wishlist/status?cardId=card&userId=someone-else'),
    );
    expect(await response.json()).toEqual({ cardId: 'card', wished: true, notify: false });
    expect(mocks.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_wikiTitle: { userId: 'owner', wikiTitle: 'Card title' } },
      }),
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
  it('persists the current owner preference without changing another user', async () => {
    expect((await patch({ cardId: 'card', notify: false, userId: 'victim' })).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({
      where: { userId: 'owner', OR: [{ cardId: 'card' }, { wikiTitle: 'Card title' }] },
      data: { notify: false },
    });
  });
  it('rejects guests, invalid types, and cards absent from the wishlist', async () => {
    mocks.session.mockResolvedValueOnce(null);
    expect((await patch({ cardId: 'card', notify: true })).status).toBe(401);
    expect((await patch({ cardId: 'card', notify: 'false' })).status).toBe(400);
    mocks.update.mockResolvedValueOnce({ count: 0 });
    expect((await patch({ cardId: 'card', notify: true })).status).toBe(404);
    expect(mocks.update).toHaveBeenCalledOnce();
  });
});
