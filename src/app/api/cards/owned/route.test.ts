import { beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ user: vi.fn(), findMany: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: m.user }));
vi.mock('@/lib/prisma', () => ({ prisma: { userCard: { findMany: m.findMany } } }));

import { POST } from './route';

const post = (body: unknown) =>
  new Request('https://example.com/api/cards/owned', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  m.user.mockResolvedValue('owner');
  m.findMany.mockResolvedValue([{ card: { wikiTitle: 'Moon' } }]);
});

it("returns the signed-in player's owned titles among the deduplicated list", async () => {
  const response = await POST(post({ wikiTitles: ['Moon', ' Moon ', 'Mars', 7] }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ owned: ['Moon'] });
  expect(m.findMany).toHaveBeenCalledWith({
    where: { userId: 'owner', card: { wikiTitle: { in: ['Moon', 'Mars'] } } },
    select: { card: { select: { wikiTitle: true } } },
    distinct: ['cardId'],
  });
});

it('requires a session and a bounded, non-empty title list', async () => {
  m.user.mockResolvedValue(null);
  expect((await POST(post({ wikiTitles: ['Moon'] }))).status).toBe(401);
  m.user.mockResolvedValue('owner');
  expect((await POST(post({ wikiTitles: [] }))).status).toBe(400);
  expect(
    (await POST(post({ wikiTitles: Array.from({ length: 101 }, (_, i) => `T${i}`) }))).status,
  ).toBe(400);
  expect(m.findMany).not.toHaveBeenCalled();
});
