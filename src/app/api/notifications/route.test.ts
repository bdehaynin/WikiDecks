/**
 * app/api/notifications/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the bell feed: guest empty state, outbid detection
 * (latest-bid-per-auction, only lost leads) and request/trade aggregation.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { readTurnStates } from '@/lib/server/battle-turns';
import { recentBravos } from '@/lib/server/friends-feed';
import { friendsFinds } from '@/lib/server/friends-have';
import { guildAsks } from '@/lib/server/guild-asks';
import { settleOwnDueAuctions } from '@/lib/server/auctions';
import type { TurnState } from '@/lib/wiki-battle';
import { GET } from './route';

vi.mock('@/lib/server/friends-feed', () => ({ recentBravos: vi.fn(async () => null) }));
vi.mock('@/lib/server/friends-have', () => ({ friendsFinds: vi.fn(async () => null) }));
vi.mock('@/lib/server/guild-asks', () => ({ guildAsks: vi.fn(async () => null) }));
vi.mock('@/lib/server/presence', () => ({ markSeen: vi.fn(async () => undefined) }));
vi.mock('@/lib/server/battle-turns', () => ({ readTurnStates: vi.fn(async () => new Map()) }));
vi.mock('@/lib/server/auctions', () => ({ settleOwnDueAuctions: vi.fn(async () => 1) }));
vi.mock('@/lib/server/wiki-battles', () => ({
  settleExpiredBattles: vi.fn(async () => ({ closed: 0, failed: 0 })),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(async () => [{ atStake: false }]),
    bid: { findMany: vi.fn() },
    friendship: { findMany: vi.fn(), count: vi.fn() },
    trade: { findMany: vi.fn() },
    tradeCard: { findMany: vi.fn(async () => []) },
    wikiBattle: { findMany: vi.fn() },
    guildInvitation: { findMany: vi.fn() },
    auction: { findMany: vi.fn() },
    proGift: { findMany: vi.fn() },
    card: { findMany: vi.fn() },
    guildGiftReceipt: { findMany: vi.fn() },
    guildActivity: { findMany: vi.fn() },
    userAchievement: { findMany: vi.fn() },
    directMessage: { groupBy: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedBids = vi.mocked(prisma.bid.findMany);
const mockedFriendships = vi.mocked(prisma.friendship.findMany);
const mockedTrades = vi.mocked(prisma.trade.findMany);
const mockedWishlistLots = vi.mocked(prisma.auction.findMany);

function auctionBid(
  auctionId: string,
  amount: number,
  highestBidderId: string | null,
  title: string,
) {
  return {
    amount,
    createdAt: new Date('2026-10-08T12:00:00Z'),
    auction: {
      id: auctionId,
      currentBid: amount + 10,
      highestBidderId,
      expiresAt: new Date('2026-10-09T12:00:00Z'),
      updatedAt: new Date('2026-10-08T12:00:30Z'),
      card: { displayTitle: title },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
  mockedBids.mockResolvedValue([]);
  mockedFriendships.mockResolvedValue([]);
  mockedTrades.mockResolvedValue([]);
  vi.mocked(prisma.wikiBattle.findMany).mockResolvedValue([]);
  vi.mocked(prisma.guildInvitation.findMany).mockResolvedValue([]);
  mockedWishlistLots.mockResolvedValue([]);
  vi.mocked(prisma.proGift.findMany).mockResolvedValue([]);
  vi.mocked(prisma.guildGiftReceipt.findMany).mockResolvedValue([]);
  vi.mocked(prisma.guildActivity.findMany).mockResolvedValue([]);
  vi.mocked(prisma.userAchievement.findMany).mockResolvedValue([]);
  vi.mocked(prisma.directMessage.groupBy).mockResolvedValue([] as never);
});

const asked = () => new Request('http://localhost/api/notifications');

describe('GET /api/notifications', () => {
  it('returns an empty feed for guests', async () => {
    const res = await GET(asked());
    expect(await res.json()).toEqual({ notifications: [] });
    expect(mockedBids).not.toHaveBeenCalled();
  });

  it("closes the player's own lots that ran out, then reads the news again", async () => {
    mockedUserId.mockResolvedValue('u1');
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ atStake: true, due: true }]);
    const body = await (await GET(asked())).json();
    expect(settleOwnDueAuctions).toHaveBeenCalledWith('u1');
    expect(mockedBids).toHaveBeenCalledTimes(2);
    expect(body).toMatchObject({ closed: true, atStake: false });
  });

  it('still shows the news when closing a lot fails', async () => {
    mockedUserId.mockResolvedValue('u1');
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ atStake: true, due: true }]);
    vi.mocked(settleOwnDueAuctions).mockRejectedValueOnce(new Error('connection lost'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const res = await GET(asked());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ notifications: [], atStake: true });
  });

  it.each([
    [['Mira'], 'Mira said bravo'],
    [['Mira', 'Tomas'], 'Mira and Tomas said bravo'],
    [['Mira', 'Tomas', 'Lena'], 'Mira and 2 others said bravo'],
  ])('tells in one line who said bravo: %j', async (names, title) => {
    mockedUserId.mockResolvedValue('u1');
    const at = new Date('2026-10-08T12:00:00Z');
    vi.mocked(recentBravos).mockResolvedValueOnce({
      names,
      latest: { kind: 'pull', subject: 'Meryl Streep', at },
    });
    const body = await (await GET(asked())).json();
    expect(body.notifications).toEqual([
      {
        id: 'bravo',
        kind: 'bravo',
        title,
        detail: 'For pulling Meryl Streep.',
        href: '/friends',
        createdAt: at.toISOString(),
      },
    ]);
  });

  it('tells in one line which wished cards friends found', async () => {
    mockedUserId.mockResolvedValue('u1');
    const latest = { cardId: 'c1', title: 'Saturn', username: 'Mira', at: new Date() };
    const lineFor = async (count: number) => {
      vi.mocked(friendsFinds).mockResolvedValueOnce({ count, latest });
      return (await (await GET(asked())).json()).notifications[0];
    };
    expect(await lineFor(1)).toMatchObject({
      kind: 'wishlist',
      title: 'Mira has Saturn',
      detail: "It's on your wishlist.",
      href: '/catalog?q=Saturn&card=c1',
    });
    expect(await lineFor(3)).toMatchObject({
      title: 'Friends have 3 cards you want',
      detail: 'The latest is Saturn, from Mira.',
      href: '/collection/wishlist?show=friends',
    });
  });

  it('tells in one line which cards guildmates ask for', async () => {
    mockedUserId.mockResolvedValue('u1');
    const latest = { title: 'Saturn', username: 'Mira', at: new Date() };
    const lineFor = async (count: number) => {
      vi.mocked(guildAsks).mockResolvedValueOnce({ count, latest });
      return (await (await GET(asked())).json()).notifications[0];
    };
    expect(await lineFor(1)).toMatchObject({
      kind: 'guild_ask',
      title: 'Mira asks for Saturn',
      detail: 'You have a spare to gift.',
      href: '/guilds?show=requests',
    });
    expect(await lineFor(2)).toMatchObject({
      title: 'Guildmates ask for 2 cards you have',
      detail: 'The latest is Saturn, for Mira.',
    });
  });

  it('closes nothing while nothing ran out', async () => {
    mockedUserId.mockResolvedValue('u1');
    const body = await (await GET(asked())).json();
    expect(settleOwnDueAuctions).not.toHaveBeenCalled();
    expect(body.closed).toBeUndefined();
  });

  it('notifies only lost leads, newest first', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedBids.mockResolvedValue([
      auctionBid('a-out', 100, 'u-rival', 'Lost Card'),
      auctionBid('a-mine', 200, 'u-me', 'My Card'),
      // Fixtures carry the route's selection only; the mock is model-typed.
    ] as never);
    mockedFriendships.mockResolvedValueOnce([
      { id: 'f-1', createdAt: new Date('2026-10-08T13:00:00Z'), requester: { username: 'Pal' } },
    ] as never);
    mockedTrades.mockResolvedValueOnce([
      {
        id: 't-1',
        createdAt: new Date('2026-10-08T11:00:00Z'),
        senderCoins: 0,
        receiverCoins: 0,
        sender: { username: 'Trader' },
        offeredCards: [{ side: 'SENDER' }, { side: 'RECEIVER' }],
      },
    ] as never);
    const res = await GET(asked());
    const body = (await res.json()) as {
      notifications: Array<{ id: string; kind: string; href: string }>;
    };
    expect(body.notifications.map((item) => item.id)).toEqual([
      'friend:f-1',
      'outbid:a-out',
      'trade:t-1',
    ]);
    expect(body.notifications.find((item) => item.id === 'outbid:a-out')?.href).toBe(
      '/auctions?lot=a-out',
    );
  });

  it('keeps room for news when many friend requests wait for an answer', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedBids.mockResolvedValue([auctionBid('a-out', 100, 'u-rival', 'Lost Card')] as never);
    mockedFriendships.mockResolvedValueOnce(
      Array.from({ length: 20 }, (_, index) => ({
        id: `f-${index}`,
        createdAt: new Date(Date.UTC(2026, 9, 9, 12, 0, 60 - index)),
        requester: { username: `Pal${index}` },
      })) as never,
    );
    vi.mocked(prisma.friendship.count).mockResolvedValue(28);

    const body = (await (await GET(asked())).json()) as {
      notifications: Array<{ id: string; title: string }>;
    };
    expect(body.notifications.map((item) => item.id)).toEqual(['friends:f-0', 'outbid:a-out']);
    expect(body.notifications[0]?.title).toBe('28 friend requests');
  });

  it('spells out what each side of an incoming offer holds', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedTrades.mockResolvedValueOnce([
      {
        id: 't-2',
        createdAt: new Date('2026-10-08T11:00:00Z'),
        senderCoins: 50,
        receiverCoins: 0,
        sender: { username: 'Trader' },
        offeredCards: [{ side: 'SENDER' }, { side: 'SENDER' }, { side: 'RECEIVER' }],
      },
    ] as never);
    const res = await GET(asked());
    const body = (await res.json()) as { notifications: Array<{ id: string; detail: string }> };
    expect(body.notifications[0]?.detail).toBe(
      'They give 2 cards and 50 WikiCoins for 1 card of yours.',
    );
  });

  it('tells me when my own offers get an answer, skipping counters and instant bot answers', async () => {
    mockedUserId.mockResolvedValue('u-me');
    const sent = new Date('2026-10-08T09:00:00Z');
    const later = new Date('2026-10-08T12:00:00Z');
    mockedTrades.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 'a-1',
        status: 'ACCEPTED',
        receiverNote: null,
        createdAt: sent,
        resolvedAt: later,
        updatedAt: later,
        receiver: { username: 'Pal' },
      },
      {
        id: 'a-2',
        status: 'CANCELLED',
        receiverNote: 'Expired without an answer.',
        createdAt: sent,
        resolvedAt: new Date('2026-10-08T11:00:00Z'),
        updatedAt: later,
        receiver: { username: 'Quiet' },
      },
      {
        id: 'a-3',
        status: 'CANCELLED',
        receiverNote: null,
        createdAt: sent,
        resolvedAt: later,
        updatedAt: later,
        receiver: { username: 'Withdrawn' },
      },
      {
        id: 'a-4',
        status: 'REJECTED',
        receiverNote: null,
        createdAt: sent,
        resolvedAt: new Date(sent.getTime() + 1000),
        updatedAt: sent,
        receiver: { username: 'Bot', isBot: true },
      },
      {
        id: 'a-5',
        status: 'REJECTED',
        receiverNote: null,
        createdAt: sent,
        resolvedAt: new Date(sent.getTime() + 1000),
        updatedAt: sent,
        receiver: { username: 'Quick', isBot: false },
      },
    ] as never);
    const res = await GET(asked());
    const body = (await res.json()) as {
      notifications: Array<{ id: string; kind: string; title: string }>;
    };
    expect(body.notifications.map((item) => [item.id, item.title])).toEqual([
      ['trade_answer:a-1', 'Pal accepted your trade'],
      ['trade_answer:a-2', 'Your trade offer to Quiet expired'],
      ['trade_answer:a-5', 'Quick declined your trade'],
    ]);
    expect(mockedTrades.mock.calls[1]?.[0]).toMatchObject({
      where: { senderId: 'u-me', status: { not: 'PENDING' } },
    });
  });

  it('flags wanted cards on the block, skipping my own listings', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedWishlistLots.mockResolvedValueOnce([
      {
        id: 'a-wish',
        currentBid: 0,
        startingBid: 120,
        createdAt: new Date('2026-10-08T15:00:00Z'),
        card: { displayTitle: 'Grail Card' },
      },
    ] as never);
    const res = await GET(asked());
    const body = (await res.json()) as {
      notifications: Array<{ id: string; kind: string; href: string; detail: string }>;
    };
    const item = body.notifications.find((entry) => entry.id === 'wishlist:a-wish');
    expect(item?.kind).toBe('wishlist');
    expect(item?.href).toBe('/auctions?lot=a-wish');
    expect(item?.detail).toContain('120 WikiCoins');
  });

  it('notifies sellers when a completed auction has credited their balance', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedWishlistLots.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 'sale-1',
        currentBid: 245,
        saleFee: 12,
        updatedAt: new Date('2026-10-08T16:00:00Z'),
        card: { displayTitle: 'Sale card' },
        highestBidder: { username: 'Lumen' },
      },
    ] as never);
    const response = await GET(asked());
    const body = (await response.json()) as {
      notifications: Array<{ id: string; title: string; detail: string }>;
    };
    expect(body.notifications).toContainEqual(
      expect.objectContaining({
        id: 'sale:sale-1',
        title: 'Sale card sold',
        detail: 'Lumen bought it for 245 WikiCoins. You received 233 WikiCoins.',
      }),
    );
  });
});

it('links incoming guild invitations to the guild inbox', async () => {
  mockedUserId.mockResolvedValue('u-me');
  vi.mocked(prisma.guildInvitation.findMany).mockResolvedValue([
    { id: 'invite', guild: { name: 'Keepers' }, createdAt: new Date() },
  ] as never);
  const result = await (await GET(asked())).json();
  expect(result.notifications).toContainEqual(
    expect.objectContaining({
      kind: 'guild_invite',
      href: '/guilds',
      title: 'Invitation to Keepers',
    }),
  );
});

describe('a card gifted by a guildmate', () => {
  beforeEach(() => {
    mockedUserId.mockResolvedValue('u-me');
    vi.mocked(prisma.guildGiftReceipt.findMany).mockResolvedValue([
      { id: 'receipt', userId: 'u-me', day: '2026-12-19', createdAt: new Date() },
    ] as never);
  });

  it('names the giver', async () => {
    vi.mocked(prisma.guildActivity.findMany).mockResolvedValue([
      { sourceKey: 'gift:receipt', userId: 'u-giver' },
    ] as never);
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'u-giver', username: 'maya' },
    ] as never);
    const result = await (await GET(asked())).json();
    expect(result.notifications).toContainEqual(
      expect.objectContaining({
        kind: 'guild_gift',
        href: '/collection',
        title: 'maya gifted you a card',
      }),
    );
  });

  it('still tells the player when the giver is not known', async () => {
    const result = await (await GET(asked())).json();
    expect(result.notifications).toContainEqual(
      expect.objectContaining({ title: 'A guildmate gifted you a card' }),
    );
  });
});

it('lists achievements reached but not claimed, and skips retired codes', async () => {
  mockedUserId.mockResolvedValue('u-me');
  vi.mocked(prisma.userAchievement.findMany).mockResolvedValue([
    { id: 'ua1', unlockedAt: new Date('2026-12-20T01:00:00Z'), achievement: { code: 'WINS_5' } },
    {
      id: 'ua2',
      unlockedAt: new Date('2026-12-20T00:00:00Z'),
      achievement: { code: 'HAGGLER_50' },
    },
  ] as never);
  const result = await (await GET(asked())).json();
  const ready = result.notifications.filter(
    (item: { kind: string }) => item.kind === 'achievement_ready',
  );
  expect(ready).toEqual([
    expect.objectContaining({
      id: 'achievement_ready:ua1',
      title: 'Achievement unlocked: Duelist',
      href: '/rewards',
    }),
  ]);
  expect(vi.mocked(prisma.userAchievement.findMany).mock.calls[0]![0]).toMatchObject({
    where: { userId: 'u-me', claimedAt: null },
  });
});

it('sums up several unlocked achievements in one line', async () => {
  mockedUserId.mockResolvedValue('u-me');
  vi.mocked(prisma.userAchievement.findMany).mockResolvedValue([
    { id: 'ua1', unlockedAt: new Date('2026-12-20T01:00:00Z'), achievement: { code: 'WINS_5' } },
    { id: 'ua3', unlockedAt: new Date('2026-12-21T01:00:00Z'), achievement: { code: 'WINS_25' } },
  ] as never);
  const result = await (await GET(asked())).json();
  const ready = result.notifications.filter(
    (item: { kind: string }) => item.kind === 'achievement_ready',
  );
  expect(ready).toEqual([
    expect.objectContaining({ id: 'achievement_ready:ua3', title: '2 achievements unlocked' }),
  ]);
});

it('has one line per player who wrote something still unread', async () => {
  mockedUserId.mockResolvedValue('u-me');
  vi.mocked(prisma.directMessage.groupBy).mockResolvedValue([
    {
      senderId: 'u-bob',
      _count: { _all: 3 },
      _max: { createdAt: new Date('2026-12-22T10:00:00Z') },
    },
    { senderId: 'u-gone', _count: { _all: 1 }, _max: { createdAt: new Date() } },
  ] as never);
  vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: 'u-bob', username: 'bob' }] as never);
  const result = await (await GET(asked())).json();
  expect(result.notifications).toEqual([
    expect.objectContaining({
      kind: 'message',
      title: '3 new messages from bob',
      href: '/messages?with=u-bob',
    }),
  ]);
});

describe('what the player missed', () => {
  it('says whose turn a battle left alone is, and that one was lost on time', async () => {
    mockedUserId.mockResolvedValue('u-me');
    const players = [
      { id: 'u-rival', deck: { length: 3 } },
      { id: 'u-me', deck: { length: 3 } },
    ];
    const waits = { players, pending: null, turnUserId: 'u-rival', winnerId: null };
    vi.mocked(readTurnStates).mockResolvedValueOnce(
      new Map<string, TurnState>([
        ['b-mine', { ...waits, pending: { attackerId: 'u-rival' } }],
        ['b-theirs', waits],
        ['b-lost', { ...waits, turnUserId: null, winnerId: 'u-rival' }],
      ]),
    );
    const at = new Date('2026-10-08T12:00:00Z');
    // The rival changed name since the battle began.
    const names = {
      challenger: { id: 'u-rival', username: 'Rival' },
      opponent: { username: 'Me' },
    };
    vi.mocked(prisma.wikiBattle.findMany).mockImplementation(((args: {
      where: { status: unknown };
    }) => {
      const { status } = args.where;
      if (status === 'completed')
        return Promise.resolve([{ ...names, id: 'b-lost', updatedAt: at }]);
      if (status === 'pending') return Promise.resolve([]);
      return Promise.resolve([
        {
          ...names,
          id: 'b-mine',
          status: 'active',
          updatedAt: at,
        },
        {
          ...names,
          id: 'b-theirs',
          status: 'active',
          updatedAt: at,
        },
      ]);
    }) as never);
    const body = (await (await GET(asked())).json()) as {
      notifications: Array<{ id: string; title: string; detail: string }>;
    };
    expect(body.notifications.map(({ id, title }) => [id, title])).toEqual([
      ['battle_turn:b-mine', 'Your turn against Rival'],
      ['battle_over:b-lost', 'You lost against Rival'],
    ]);
    expect(body.notifications[0]!.detail).toContain('Answer the quiz');
  });

  it('puts more than three waiting battles on one line', async () => {
    mockedUserId.mockResolvedValue('u-me');
    const players = [
      { id: 'u-rival', deck: { length: 3 } },
      { id: 'u-me', deck: { length: 3 } },
    ];
    const ids = ['b-1', 'b-2', 'b-3', 'b-4'];
    vi.mocked(readTurnStates).mockResolvedValueOnce(
      new Map<string, TurnState>(
        ids.map((id) => [id, { players, pending: null, turnUserId: 'u-me', winnerId: null }]),
      ),
    );
    vi.mocked(prisma.wikiBattle.findMany).mockImplementation(((args: {
      where: { status: unknown };
    }) =>
      Promise.resolve(
        typeof args.where.status === 'string'
          ? []
          : ids.map((id, index) => ({
              id,
              status: 'active',
              challenger: { id: 'u-rival', username: 'Rival' },
              opponent: { username: 'Me' },
              updatedAt: new Date(Date.UTC(2026, 9, 8, 12, index)),
            })),
      )) as never);
    const body = (await (await GET(asked())).json()) as {
      notifications: Array<{ id: string; title: string; href: string; createdAt: string }>;
    };
    expect(body.notifications).toEqual([
      expect.objectContaining({
        id: 'battle_turn:all',
        title: 'Your turn in 4 battles',
        href: '/battle',
        createdAt: '2026-10-08T12:05:00.000Z',
      }),
    ]);
  });

  it('keeps an old unread message in a list full of news, and names unsold lots', async () => {
    mockedUserId.mockResolvedValue('u-me');
    vi.mocked(prisma.auction.findMany).mockImplementation(((args: {
      where: { sellerId?: unknown; status: unknown };
    }) => {
      if (args.where.sellerId !== 'u-me') return Promise.resolve([]);
      const lot = (index: number) => ({
        id: `s-${index}`,
        currentBid: 5,
        updatedAt: new Date(Date.UTC(2026, 9, 8, 12, 59 - index)),
        card: { displayTitle: `Card ${index}` },
        highestBidder: { username: 'Buyer' },
      });
      return Promise.resolve(
        args.where.status === 'EXPIRED'
          ? [lot(0)]
          : Array.from({ length: 34 }, (_, index) => lot(index + 1)),
      );
    }) as never);
    vi.mocked(prisma.directMessage.groupBy).mockResolvedValue([
      {
        senderId: 'u-pal',
        _count: { _all: 1 },
        _max: { createdAt: new Date('2026-10-01T00:00:00Z') },
      },
    ] as never);
    vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: 'u-pal', username: 'Pal' }] as never);
    const body = (await (await GET(asked())).json()) as {
      notifications: Array<{ id: string; title: string }>;
    };
    expect(body.notifications).toHaveLength(30);
    expect(body.notifications[0]!.title).toBe('Card 0 did not sell');
    expect(body.notifications.at(-1)!.id).toBe('message:u-pal');
  });
});
