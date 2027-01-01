import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  self: 'a',
  user: vi.fn(),
  rows: vi.fn(),
  blocks: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  move: vi.fn(),
  count: vi.fn(),
  lock: vi.fn(),
  transaction: vi.fn(),
  attempt: vi.fn(),
  ring: vi.fn(),
  asked: vi.fn(),
  accepted: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: async () => mocks.self }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: mocks.user },
    friendship: { count: mocks.count },
    $transaction: mocks.transaction,
  },
}));
vi.mock('@/lib/server/shared-rate-limit', () => ({
  SharedRateLimiter: class {
    attempt = mocks.attempt;
  },
  friendAlertLimiter: { attempt: mocks.ring },
}));

vi.mock('@/lib/server/friend-push', () => ({
  pushFriendRequest: mocks.asked,
  pushFriendAccepted: mocks.accepted,
}));

import { friendInviteCode } from '@/lib/server/friend-invite';
import { POST } from './route';

function request(otherId: string, invite?: string | null) {
  return new Request('https://wiki-decks.com/api/friends/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId: otherId, invite }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.self = 'a';
  mocks.attempt.mockResolvedValue({ allowed: true });
  mocks.ring.mockResolvedValue({ allowed: true });
  mocks.user.mockResolvedValue({ id: 'b', username: 'Other' });
  mocks.rows.mockResolvedValue([]);
  mocks.blocks.mockResolvedValue([]);
  mocks.create.mockResolvedValue({ id: 'friendship' });
  mocks.move.mockResolvedValue({ id: 'mine' });
  mocks.count.mockResolvedValue(0);
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret');
  mocks.update.mockResolvedValue({ count: 1 });
  mocks.transaction.mockImplementation((run) =>
    run({
      $executeRaw: mocks.lock,
      userBlock: { findMany: mocks.blocks },
      friendship: {
        findMany: mocks.rows,
        create: mocks.create,
        update: mocks.move,
        updateMany: mocks.update,
      },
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

  it('does not ring again for a request cancelled and sent a second time', async () => {
    mocks.ring.mockResolvedValue({ allowed: false });
    expect((await POST(request('b'))).status).toBe(201);
    expect(mocks.ring).toHaveBeenCalledWith('a:b');
    expect(mocks.asked).not.toHaveBeenCalled();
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

describe('a friend who comes from an invite link', () => {
  const byInviter = { requesterId: 'b', addresseeId: 'a', status: 'ACCEPTED' };

  it('becomes a friend at once, and the player who sent the link is told', async () => {
    const response = await POST(request('b', friendInviteCode('b')));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ status: 'ACCEPTED' });
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: byInviter }));
    expect(mocks.accepted).toHaveBeenCalledWith('a', 'b');
    expect(mocks.asked).not.toHaveBeenCalled();
  });

  it('no longer waits when they had already asked', async () => {
    mocks.rows.mockResolvedValue([
      { id: 'mine', requesterId: 'a', addresseeId: 'b', status: 'PENDING' },
    ]);
    expect((await POST(request('b', friendInviteCode('b')))).status).toBe(201);
    expect(mocks.move).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'mine' }, data: expect.objectContaining(byInviter) }),
    );
  });

  it('only asks with a code of their own, a used-up day or after a refusal', async () => {
    const pending = expect.objectContaining({
      data: { requesterId: 'a', addresseeId: 'b', status: 'PENDING' },
    });
    await POST(request('b', friendInviteCode('a')));
    expect(mocks.create).toHaveBeenLastCalledWith(pending);
    mocks.count.mockResolvedValue(10);
    await POST(request('b', friendInviteCode('b')));
    expect(mocks.create).toHaveBeenLastCalledWith(pending);
    expect(mocks.create).toHaveBeenCalledTimes(2);

    mocks.count.mockResolvedValue(0);
    mocks.rows.mockResolvedValue([
      { id: 'old', requesterId: 'a', addresseeId: 'b', status: 'REJECTED' },
    ]);
    const again = await POST(request('b', friendInviteCode('b')));
    expect(await again.json()).toMatchObject({ status: 'PENDING' });
    expect(mocks.accepted).not.toHaveBeenCalled();
  });

  it('stays out while one of them has blocked the other', async () => {
    mocks.blocks.mockResolvedValue([{ blockerId: 'b' }]);
    expect((await POST(request('b', friendInviteCode('b')))).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
