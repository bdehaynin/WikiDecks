import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentUser: vi.fn(),
  friendsOf: vi.fn(),
  findMany: vi.fn(),
  known: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.currentUser }));
vi.mock('@/lib/prisma', () => ({ prisma: { friendship: { findMany: mocks.findMany } } }));
vi.mock('@/lib/server/social', () => ({
  friendsOf: mocks.friendsOf,
  friendUserSelect: {},
  FRIEND_LIST_PAGE_SIZE: 50,
}));
vi.mock('@/lib/server/friends-of-friends', () => ({ friendsOfFriends: mocks.known }));
vi.mock('@/lib/avatar', () => ({ toAvatarCardView: () => null }));

import { GET } from './route';

function pendingRow(id: string) {
  return {
    id,
    createdAt: new Date('2026-10-13T00:00:00.000Z'),
    requester: { id: `user-${id}`, username: id, avatar: null },
    addressee: { id: `user-${id}`, username: id, avatar: null },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.currentUser.mockResolvedValue('self');
  mocks.friendsOf.mockResolvedValue({ friends: [], nextCursor: null });
  mocks.findMany.mockResolvedValue([]);
  mocks.known.mockResolvedValue([]);
});

describe('GET /api/friends', () => {
  it('returns bounded pages and independent next cursors for all three lists', async () => {
    const incoming = Array.from({ length: 51 }, (_, index) => pendingRow(`incoming-${index}`));
    mocks.findMany.mockResolvedValueOnce(incoming).mockResolvedValueOnce([]);
    mocks.friendsOf.mockResolvedValue({
      friends: [],
      nextCursor: 'friend-page-2',
    });

    const response = await GET(
      new Request(
        'https://wiki-decks.com/api/friends?friendsCursor=friend-page-1&incomingCursor=in-page-1&outgoingCursor=out-page-1',
      ),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.incoming).toHaveLength(50);
    expect(body.nextCursors).toEqual({
      friends: 'friend-page-2',
      incoming: 'incoming-49',
      outgoing: null,
    });
    expect(mocks.friendsOf).toHaveBeenCalledWith('self', 'friend-page-1');
    expect(mocks.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        cursor: { id: 'in-page-1' },
        skip: 1,
        take: 51,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(mocks.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: { id: 'out-page-1' }, skip: 1, take: 51 }),
    );
  });

  it('adds friends of friends to the first page only, and does without them on an error', async () => {
    mocks.friendsOf.mockResolvedValue({ friends: [{ userId: 'ann' }], nextCursor: null });
    mocks.known.mockResolvedValueOnce([{ userId: 'ben', through: ['Ann'] }]);
    const url = 'https://wiki-decks.com/api/friends';
    expect((await (await GET(new Request(url))).json()).known).toHaveLength(1);
    expect(mocks.known).toHaveBeenCalledWith('self', ['ann']);
    expect((await (await GET(new Request(`${url}?friendsCursor=f1`))).json()).known).toEqual([]);
    expect(mocks.known).toHaveBeenCalledTimes(1);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.known.mockRejectedValueOnce(new Error('down'));
    const answer = await GET(new Request(url));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ friends: [{ userId: 'ann' }], known: [] });
  });

  it('rejects oversized cursors before querying the database', async () => {
    const response = await GET(
      new Request(`https://wiki-decks.com/api/friends?incomingCursor=${'x'.repeat(129)}`),
    );
    expect(response.status).toBe(400);
    expect(mocks.friendsOf).not.toHaveBeenCalled();
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it('does not query friendship data when signed out', async () => {
    mocks.currentUser.mockResolvedValue(null);
    const response = await GET(new Request('https://wiki-decks.com/api/friends'));
    expect(response.status).toBe(401);
    expect(mocks.friendsOf).not.toHaveBeenCalled();
    expect(mocks.findMany).not.toHaveBeenCalled();
  });
});
