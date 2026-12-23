import { expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  friendship: {
    findFirst: vi.fn(),
    deleteMany: vi.fn(async () => ({ count: 1 })),
  },
  trade: { updateMany: vi.fn(async () => ({ count: 1 })) },
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn(async () => 'a') }));
vi.mock('@/lib/prisma', () => ({
  prisma: { $transaction: (run: (client: typeof tx) => unknown) => run(tx) },
}));

import { POST } from './route';

const remove = () =>
  POST(
    new Request('http://localhost/api/friends/remove', {
      method: 'POST',
      body: JSON.stringify({ friendshipId: 'f' }),
    }),
  );

it('cancels the trade offers waiting between the two, both ways', async () => {
  tx.friendship.findFirst.mockResolvedValue({ requesterId: 'a', addresseeId: 'b' });
  expect((await remove()).status).toBe(200);
  expect(tx.trade.updateMany).toHaveBeenCalledWith({
    where: {
      status: 'PENDING',
      OR: [
        { senderId: 'a', receiverId: 'b' },
        { senderId: 'b', receiverId: 'a' },
      ],
    },
    data: { status: 'CANCELLED', resolvedAt: expect.any(Date) },
  });
});

it("touches nothing for somebody else's friendship", async () => {
  tx.trade.updateMany.mockClear();
  tx.friendship.findFirst.mockResolvedValue(null);
  expect((await remove()).status).toBe(404);
  expect(tx.trade.updateMany).not.toHaveBeenCalled();
});
