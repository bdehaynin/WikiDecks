import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  user: vi.fn(),
  find: vi.fn(),
  count: vi.fn(),
  upsert: vi.fn(),
  list: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: m.user }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    userTagColor: { findUnique: m.find, count: m.count, upsert: m.upsert, findMany: m.list },
  },
}));
import { GET, POST } from './route';
beforeEach(() => {
  vi.resetAllMocks();
  m.user.mockResolvedValue('owner');
  m.count.mockResolvedValue(0);
  m.find.mockResolvedValue(null);
  m.upsert.mockResolvedValue({});
});
const request = (body: unknown) =>
  new Request('https://example.com/api/collection/tag-colors', {
    method: 'POST',
    body: JSON.stringify(body),
  });
it('requires authentication for both reads and writes', async () => {
  m.user.mockResolvedValue(null);
  expect((await GET()).status).toBe(401);
  expect((await POST(request({ name: 'tag', color: '#ff0000' }))).status).toBe(401);
  expect(m.upsert).not.toHaveBeenCalled();
});
it('persists a normalized color only in the authenticated user namespace', async () => {
  expect(
    (await POST(request({ userId: 'someone-else', name: ' #My tag ', color: '#AABBCC' }))).status,
  ).toBe(200);
  expect(m.upsert).toHaveBeenCalledWith({
    where: { userId_name: { userId: 'owner', name: 'my tag' } },
    create: { userId: 'owner', name: 'my tag', color: '#aabbcc' },
    update: { color: '#aabbcc' },
  });
});
it('rejects invalid CSS and unbounded names without writing', async () => {
  for (const body of [
    { name: 'tag', color: 'url(evil)' },
    { name: 'x'.repeat(25), color: '#123456' },
    null,
  ])
    expect((await POST(request(body))).status).toBe(400);
  expect(m.upsert).not.toHaveBeenCalled();
});
it('reads only this account colors with a bounded query', async () => {
  m.list.mockResolvedValue([{ name: 'tag', color: '#123456' }]);
  expect(await (await GET()).json()).toEqual({ colors: { tag: '#123456' } });
  expect(m.list).toHaveBeenCalledWith({
    where: { userId: 'owner' },
    select: { name: true, color: true },
    take: 500,
  });
});
