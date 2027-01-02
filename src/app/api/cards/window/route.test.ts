import { beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  user: vi.fn(),
  count: vi.fn(),
  card: vi.fn(),
  wish: vi.fn(),
  friends: vi.fn(),
  wanting: vi.fn(),
}));
vi.mock('@/lib/server/friends-have', () => ({
  friendsWithCard: m.friends,
  friendsWantingCard: m.wanting,
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: m.user }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    userCard: { count: m.count },
    card: { findUnique: m.card },
    profileWishlist: { findUnique: m.wish },
  },
}));

import { GET } from './route';

const ask = (query: string) => GET(new Request(`https://example.test/api/cards/window?${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  m.user.mockResolvedValue('owner');
  m.count.mockResolvedValue(3);
  m.card.mockResolvedValue({ wikiTitle: 'Zeus', extract: 'Zeus is a god.' });
  m.wish.mockResolvedValue({ notify: false });
  m.friends.mockResolvedValue([]);
  m.wanting.mockResolvedValue([]);
});

it("answers with the signed-in player's copies and wish, and the stored text", async () => {
  const response = await ask('id=card&userId=someone-else');
  expect(await response.json()).toEqual({
    owned: { count: 3 },
    wish: { cardId: 'card', wished: true, notify: false },
    text: { id: 'card', extract: 'Zeus is a god.' },
  });
  expect(m.count).toHaveBeenCalledWith({ where: { userId: 'owner', cardId: 'card' } });
  expect(m.wish.mock.calls[0]![0].where.userId_wikiTitle).toEqual({
    userId: 'owner',
    wikiTitle: 'Zeus',
  });
});

it('leaves out a text not stored yet, which the window then asks for', async () => {
  m.card.mockResolvedValue({ wikiTitle: 'Zeus', extract: ' ' });
  m.wish.mockResolvedValue(null);
  expect(await (await ask('id=card')).json()).toEqual({
    owned: { count: 3 },
    wish: { cardId: 'card', wished: false, notify: true },
  });
});

it('names the friends who have a card the player misses, and looks for none otherwise', async () => {
  await ask('id=card');
  expect(m.friends).not.toHaveBeenCalled();
  m.count.mockResolvedValue(0);
  expect((await (await ask('id=card')).json()).owned).toEqual({ count: 0 });
  m.friends.mockResolvedValue([{ username: 'Mira' }]);
  expect((await (await ask('id=card')).json()).owned).toEqual({
    count: 0,
    friends: [{ username: 'Mira' }],
  });
});

it('names the friends who want a card the player has', async () => {
  m.wanting.mockResolvedValue([{ username: 'Mira' }]);
  expect((await (await ask('id=card')).json()).owned).toEqual({
    count: 3,
    wanting: [{ username: 'Mira' }],
  });
  m.count.mockResolvedValue(0);
  m.wanting.mockClear();
  await ask('id=card');
  expect(m.wanting).not.toHaveBeenCalled();
});

it('requires a player, a card id and a card', async () => {
  m.card.mockResolvedValue(null);
  expect((await ask('id=card')).status).toBe(404);
  expect((await ask('')).status).toBe(400);
  m.user.mockResolvedValue(null);
  expect((await ask('id=card')).status).toBe(401);
});
