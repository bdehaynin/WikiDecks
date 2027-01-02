import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { friendship: { findMany: mocks.findMany } } }));

import { friendsOf, FRIEND_LIST_PAGE_SIZE } from './social';

function friendship(index: number) {
  return {
    id: `friend-${index}`,
    requesterId: 'self',
    addresseeId: `other-${index}`,
    requester: {
      id: 'self',
      username: 'Self',
      avatar: null,
      avatarCardId: null,
      avatarFocalX: 50,
      avatarFocalY: 50,
      avatarCard: null,
      lastSeenAt: null,
    },
    addressee: {
      id: `other-${index}`,
      username: `Friend ${index}`,
      avatar: null,
      avatarCardId: null,
      avatarFocalX: 50,
      avatarFocalY: 50,
      avatarCard: null,
      lastSeenAt: null,
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('friendsOf', () => {
  it('returns a bounded stable page and a cursor only when more rows exist', async () => {
    const rows = Array.from({ length: FRIEND_LIST_PAGE_SIZE + 1 }, (_, index) => friendship(index));
    mocks.findMany.mockResolvedValue(rows);

    const page = await friendsOf('self');

    expect(page.friends).toHaveLength(FRIEND_LIST_PAGE_SIZE);
    expect(page.friends[0]?.username).toBe('Friend 0');
    expect(page.nextCursor).toBe('friend-49');
    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: FRIEND_LIST_PAGE_SIZE + 1,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('uses an exclusive cursor and returns no next cursor for the final page', async () => {
    mocks.findMany.mockResolvedValue([friendship(50)]);

    const page = await friendsOf('self', 'friend-49');

    expect(page.friends).toHaveLength(1);
    expect(page.nextCursor).toBeNull();
    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { id: 'friend-49' }, skip: 1 }),
    );
  });

  it('lists the other friends when one of them deletes their account meanwhile', async () => {
    const gone = { ...friendship(1), addressee: null };
    mocks.findMany.mockResolvedValue([friendship(0), gone, friendship(2)]);

    const page = await friendsOf('self');

    expect(page.friends.map((friend) => friend.username)).toEqual(['Friend 0', 'Friend 2']);
  });

  it('lists who was here last first, and who never came back last', async () => {
    const seen = (index: number, minutesAgo: number) => {
      const row = friendship(index);
      const lastSeenAt = new Date(Date.now() - minutesAgo * 60_000);
      return { ...row, addressee: { ...row.addressee, lastSeenAt } };
    };
    mocks.findMany.mockResolvedValue([friendship(0), seen(1, 900), seen(2, 1), seen(3, 60)]);

    const page = await friendsOf('self');

    expect(page.friends.map((friend) => [friend.username, friend.online])).toEqual([
      ['Friend 2', true],
      ['Friend 3', false],
      ['Friend 1', false],
      ['Friend 0', false],
    ]);
  });
});
