import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ user: vi.fn(), count: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: m.user }));
vi.mock('@/lib/prisma', () => ({ prisma: { userCard: { count: m.count } } }));
import { GET } from './route';
beforeEach(() => {
  vi.clearAllMocks();
  m.user.mockResolvedValue('owner');
  m.count.mockResolvedValue(3);
});
it('counts exact article copies for the signed-in viewer, ignoring spoofed user ids', async () => {
  const r = await GET(
    new Request('https://example.com/api/cards/owned-count?id=card&userId=someone-else'),
  );
  expect(await r.json()).toEqual({ count: 3 });
  expect(m.count).toHaveBeenCalledWith({ where: { userId: 'owner', cardId: 'card' } });
});
it('requires authentication and a bounded card id', async () => {
  m.user.mockResolvedValue(null);
  expect((await GET(new Request('https://example.com?id=card'))).status).toBe(401);
  m.user.mockResolvedValue('owner');
  expect((await GET(new Request('https://example.com'))).status).toBe(400);
  expect(m.count).not.toHaveBeenCalled();
});
