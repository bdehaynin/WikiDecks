import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  self: 'ben' as string | null,
  update: vi.fn(),
  row: vi.fn(),
  accepted: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: async () => mocks.self }));
vi.mock('@/lib/prisma', () => ({
  prisma: { friendship: { updateMany: mocks.update, findUnique: mocks.row } },
}));
vi.mock('@/lib/server/friend-push', () => ({ pushFriendAccepted: mocks.accepted }));

import { POST } from './route';

const answer = (body: unknown) =>
  POST(
    new Request('https://wiki-decks.com/api/friends/respond', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.self = 'ben';
  mocks.update.mockResolvedValue({ count: 1 });
  mocks.row.mockResolvedValue({ requesterId: 'anna', addresseeId: 'ben', status: 'ACCEPTED' });
});

describe('answering a friend request', () => {
  it('changes only a waiting request sent to this player, and tells its sender', async () => {
    expect((await answer({ friendshipId: 'f', action: 'ACCEPT' })).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'f', addresseeId: 'ben', status: 'PENDING' },
      data: { status: 'ACCEPTED' },
    });
    expect(mocks.accepted).toHaveBeenCalledWith('ben', 'anna');
  });

  it('says nothing to the sender of a request turned down', async () => {
    expect((await answer({ friendshipId: 'f', action: 'REJECT' })).status).toBe(200);
    expect(mocks.accepted).not.toHaveBeenCalled();
  });

  it('refuses the sender, a stranger and a request already settled', async () => {
    mocks.update.mockResolvedValue({ count: 0 });
    mocks.self = 'anna';
    expect((await answer({ friendshipId: 'f', action: 'ACCEPT' })).status).toBe(403);
    mocks.self = 'ben';
    expect((await answer({ friendshipId: 'f', action: 'ACCEPT' })).status).toBe(410);
    mocks.row.mockResolvedValue(null);
    expect((await answer({ friendshipId: 'f', action: 'ACCEPT' })).status).toBe(404);
    expect(mocks.accepted).not.toHaveBeenCalled();
  });

  it('asks for a sign-in and a real answer', async () => {
    expect((await answer({ friendshipId: 'f', action: 'MAYBE' })).status).toBe(400);
    mocks.self = null;
    expect((await answer({ friendshipId: 'f', action: 'ACCEPT' })).status).toBe(401);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
