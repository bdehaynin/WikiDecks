import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getCurrentUserId, update, deleteMany } = vi.hoisted(() => ({
  getCurrentUserId: vi.fn(),
  update: vi.fn(),
  deleteMany: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { update },
    webPushSubscription: { deleteMany },
    $transaction: vi.fn((steps: unknown[]) => Promise.all(steps)),
  },
}));

import { POST } from './route';

describe('POST /api/account/sign-out-everywhere', () => {
  beforeEach(() => vi.clearAllMocks());

  it('refuses a visitor', async () => {
    getCurrentUserId.mockResolvedValue(null);
    expect((await POST()).status).toBe(401);
    expect(update).not.toHaveBeenCalled();
  });

  it('ends the sessions and the push notifications of this player only', async () => {
    getCurrentUserId.mockResolvedValue('u1');
    expect((await POST()).status).toBe(200);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { sessionsValidFrom: expect.any(Date) },
    });
    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });
});
