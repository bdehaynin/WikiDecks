import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const db = vi.hoisted(() => ({
  card: { findUnique: vi.fn() },
  profileWishlist: { upsert: vi.fn() },
}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

import { addWishlist } from './wishlist';

beforeEach(() => {
  vi.clearAllMocks();
  db.card.findUnique.mockResolvedValue({ wikiTitle: 'Niels Bohr' });
});

it.each([
  ['two hearts at once', 'P2002'],
  ['a heart while the other tap removes it', 'P2025'],
])('answers %s as wanted, not as a failure', async (_case, code) => {
  const race = Object.assign(new Error('Lost the race'), { code });
  db.profileWishlist.upsert.mockRejectedValueOnce(race).mockResolvedValueOnce({
    id: 'want-1',
    wikiTitle: 'Niels Bohr',
    cardId: 'card-1',
    createdAt: new Date(0),
    card: null,
  });

  await expect(addWishlist('player-1', 'card-1')).resolves.toMatchObject({ ok: true });
  expect(db.profileWishlist.upsert).toHaveBeenCalledTimes(2);
});

it('still reports a real failure', async () => {
  db.profileWishlist.upsert.mockRejectedValue(new Error('offline'));
  await expect(addWishlist('player-1', 'card-1')).rejects.toThrow('offline');
});
