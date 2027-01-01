import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  self: 'a',
  user: vi.fn(),
  rows: vi.fn(),
  blocks: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  lock: vi.fn(),
  transaction: vi.fn(),
  attempt: vi.fn(),
  asked: vi.fn(),
  accepted: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: async () => mocks.self }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: mocks.user }, $transaction: mocks.transaction },
}));
vi.mock('@/lib/server/shared-rate-limit', () => ({
  SharedRateLimiter: class {
    attempt = mocks.attempt;
  },
}));

vi.mock('@/lib/server/friend-push', () => ({
  pushFriendRequest: mocks.asked,
  pushFriendAccepted: mocks.accepted,
}));

import { POST } from './route';

function request(otherId: string) {
  return new Request('https://wiki-decks.com/api/friends/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId: otherId }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.self = 'a';
  mocks.attempt.mockResolvedValue({ allowed: true });
  mocks.user.mockResolvedValue({ id: 'b', username: 'Other' });
  mocks.rows.mockResolvedValue([]);
  mocks.blocks.mockResolvedValue([]);
  mocks.create.mockResolvedValue({ id: 'friendship' });
  mocks.update.mockResolvedValue({ count: 1 });
  mocks.transaction.mockImplementation((run) =>
    run({
      $executeRaw: mocks.lock,
      userBlock: { findMany: mocks.blocks },
      friendship: { findMany: mocks.rows, create: mocks.create, updateMany: mocks.update },
    }),
  );
});

describe('friend request consent and pair serialization', () => {
  it('makes the actual sender the requester when reviving a reverse rejected request', async () => {
    mocks.rows.mockResolvedValue([
      { id: 'old', requesterId: 'b', addresseeId: 'a', status: 'REJECTED' },
    ]);
    expect((await POST(request('b'))).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'old', status: 'REJECTED' },
      data: { status: 'PENDING', requesterId: 'a', addresseeId: 'b', createdAt: expect.any(Date) },
    });
    expect(mocks.create).not.toHaveBeenCalled();
    // Somebody who said no once is not rung again.
    expect(mocks.asked).not.toHaveBeenCalled();
  });

  it('tells the other player about a new request, or that theirs was accepted', async () => {
    expect((await POST(request('b'))).status).toBe(201);
    expect(mocks.asked).toHaveBeenCalledWith('a', 'b');
    mocks.rows.mockResolvedValue([
      { id: 'theirs', requesterId: 'b', addresseeId: 'a', status: 'PENDING' },
    ]);
    expect((await POST(request('b'))).status).toBe(200);
    expect(mocks.accepted).toHaveBeenCalledWith('a', 'b');
    expect(mocks.asked).toHaveBeenCalledTimes(1);
  });

  it('stops a flood of requests before it reaches anyone', async () => {
    mocks.attempt.mockResolvedValue({ allowed: false });
    expect((await POST(request('b'))).status).toBe(429);
    expect(mocks.user).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('refuses a request while either player has blocked the other', async () => {
    for (const blockerId of ['a', 'b']) {
      mocks.blocks.mockResolvedValue([{ blockerId }]);
      expect((await POST(request('b'))).status).toBe(403);
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('locks both request directions with the same key before inspecting the relationship', async () => {
    expect((await POST(request('b'))).status).toBe(201);
    const firstKey = mocks.lock.mock.calls[0]![1];
    expect(mocks.lock.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.rows.mock.invocationCallOrder[0]!,
    );
    mocks.self = 'b';
    mocks.rows.mockResolvedValue([
      { id: 'friendship', requesterId: 'a', addresseeId: 'b', status: 'PENDING' },
    ]);
    expect((await POST(request('a'))).status).toBe(200);
    expect(mocks.lock.mock.calls[1]![1]).toEqual(firstKey);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'friendship', status: 'PENDING' },
      data: { status: 'ACCEPTED' },
    });
  });

  it('does not let an outgoing request accept itself', async () => {
    mocks.rows.mockResolvedValue([
      { id: 'friendship', requesterId: 'a', addresseeId: 'b', status: 'PENDING' },
    ]);
    expect((await POST(request('b'))).status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
