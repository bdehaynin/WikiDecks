/**
 * app/api/notifications/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the bell feed: guest empty state, outbid detection
 * (latest-bid-per-auction, only lost leads) and request/trade aggregation.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    bid: { findMany: vi.fn() },
    friendship: { findMany: vi.fn(), count: vi.fn() },
    trade: { findMany: vi.fn() },
    tacticalDuel: { findMany: vi.fn() },
    wikiBattle: { findMany: vi.fn() },
    roomInvite: { findMany: vi.fn() },
    guildInvitation: { findMany: vi.fn() },
    auction: { findMany: vi.fn() },
    proGift: { findMany: vi.fn() },
    contestResult: { findMany: vi.fn() },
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
const mockedChallenges = vi.mocked(prisma.tacticalDuel.findMany);
const mockedInvites = vi.mocked(prisma.roomInvite.findMany);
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
  mockedChallenges.mockResolvedValue([]);
  vi.mocked(prisma.wikiBattle.findMany).mockResolvedValue([]);
  mockedInvites.mockResolvedValue([]);
  vi.mocked(prisma.guildInvitation.findMany).mockResolvedValue([]);
  mockedWishlistLots.mockResolvedValue([]);
  vi.mocked(prisma.proGift.findMany).mockResolvedValue([]);
  vi.mocked(prisma.contestResult.findMany).mockResolvedValue([]);
  vi.mocked(prisma.guildGiftReceipt.findMany).mockResolvedValue([]);
  vi.mocked(prisma.guildActivity.findMany).mockResolvedValue([]);
  vi.mocked(prisma.userAchievement.findMany).mockResolvedValue([]);
  vi.mocked(prisma.directMessage.groupBy).mockResolvedValue([] as never);
});

describe('GET /api/notifications', () => {
  it('returns an empty feed for guests', async () => {
    const res = await GET();
    expect(await res.json()).toEqual({ notifications: [] });
    expect(mockedBids).not.toHaveBeenCalled();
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
    mockedChallenges.mockResolvedValue([
      {
        id: 'd-1',
        createdAt: new Date('2026-10-08T14:00:00Z'),
        challenger: { username: 'Rival' },
      },
    ] as never);
    mockedInvites.mockResolvedValue([
      {
        id: 'i-1',
        createdAt: new Date('2026-10-08T10:00:00Z'),
        inviter: { username: 'Host' },
        room: { code: 'WK-89A2' },
      },
    ] as never);

    const res = await GET();
    const body = (await res.json()) as {
      notifications: Array<{ id: string; kind: string; href: string }>;
    };
    expect(body.notifications.map((item) => item.id)).toEqual([
      'duel:d-1',
      'friend:f-1',
      'outbid:a-out',
      'trade:t-1',
      'room:i-1',
    ]);
    expect(body.notifications.find((item) => item.id === 'outbid:a-out')?.href).toBe(
      '/auctions?q=Lost%20Card',
    );
    expect(body.notifications.find((item) => item.id === 'duel:d-1')?.href).toBe('/duels');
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

    const body = (await (await GET()).json()) as {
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
    const res = await GET();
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
    const res = await GET();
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
    const res = await GET();
    const body = (await res.json()) as {
      notifications: Array<{ id: string; kind: string; href: string; detail: string }>;
    };
    const item = body.notifications.find((entry) => entry.id === 'wishlist:a-wish');
    expect(item?.kind).toBe('wishlist');
    expect(item?.href).toBe('/auctions?q=Grail%20Card');
    expect(item?.detail).toContain('120 WikiCoins');
  });

  it('notifies sellers when a completed auction has credited their balance', async () => {
    mockedUserId.mockResolvedValue('u-me');
    mockedWishlistLots.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 'sale-1',
        currentBid: 245,
        updatedAt: new Date('2026-10-08T16:00:00Z'),
        card: { displayTitle: 'Sale card' },
        highestBidder: { username: 'Lumen' },
      },
    ] as never);
    const response = await GET();
    const body = (await response.json()) as {
      notifications: Array<{ id: string; title: string; detail: string }>;
    };
    expect(body.notifications).toContainEqual(
      expect.objectContaining({
        id: 'sale:sale-1',
        title: 'Sale card sold',
        detail: expect.stringContaining('Lumen bought it for 245 WikiCoins'),
      }),
    );
  });
});

it('links incoming guild invitations to the guild inbox', async () => {
  mockedUserId.mockResolvedValue('u-me');
  vi.mocked(prisma.guildInvitation.findMany).mockResolvedValue([
    { id: 'invite', guild: { name: 'Keepers' }, createdAt: new Date() },
  ] as never);
  const result = await (await GET()).json();
  expect(result.notifications).toContainEqual(
    expect.objectContaining({
      kind: 'guild_invite',
      href: '/guilds',
      title: 'Invitation to Keepers',
    }),
  );
});

describe('weekly contest prizes', () => {
  it('links a recent prize to the contest tab', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('me');
    vi.mocked(prisma.contestResult.findMany).mockResolvedValue([
      {
        id: 'r1',
        rank: 2,
        coins: 300,
        prizeCardIds: ['a', 'b', 'c', 'd', 'e'],
        proPack: false,
        proPackOpenedAt: null,
        createdAt: new Date('2026-12-21T00:01:00Z'),
      },
    ] as never);
    vi.mocked(prisma.card.findMany).mockResolvedValue([
      { id: 'a', displayTitle: 'History of virology', rarity: 'RARE' },
      { id: 'b', displayTitle: 'Charles III', rarity: 'LEGENDARY' },
      { id: 'c', displayTitle: 'Sukhoi Su-57', rarity: 'ULTRA_RARE' },
      { id: 'd', displayTitle: 'Adobe Creative Cloud', rarity: 'SUPER_RARE' },
      { id: 'e', displayTitle: 'Joint Strike Fighter program', rarity: 'SUPER_RARE' },
    ] as never);
    const body = await (await GET()).json();
    expect(body.notifications).toEqual([
      expect.objectContaining({
        id: 'contest_prize:r1',
        kind: 'contest_prize',
        title: 'You finished #2 in the weekly contest',
        href: '/leaderboard#contest',
      }),
    ]);
    expect(body.notifications[0].detail).toBe(
      'You won 300 WikiCoins and 5 cards, already in your collection: Charles III, Sukhoi Su-57 and 3 more. Tap to see them.',
    );
    expect(body.notifications[0].detail).not.toContain('pack');
  });

  it('sends the winner to the Packs page to open their PRO pack', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('me');
    vi.mocked(prisma.contestResult.findMany).mockResolvedValue([
      {
        id: 'r2',
        rank: 1,
        coins: 500,
        prizeCardIds: [],
        proPack: true,
        proPackOpenedAt: null,
        createdAt: new Date('2026-12-28T00:01:00Z'),
      },
    ] as never);
    const body = await (await GET()).json();
    expect(body.notifications).toEqual([
      expect.objectContaining({
        id: 'contest_prize:r2',
        title: 'You won the weekly contest',
        detail: 'You won 500 WikiCoins and a free PRO pack. Tap to open it on the Packs page.',
        href: '/pack#contest-prize',
      }),
    ]);
  });

  it('tells the other ranked players they won coins only', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('me');
    vi.mocked(prisma.contestResult.findMany).mockResolvedValue([
      {
        id: 'r3',
        rank: 2,
        coins: 300,
        prizeCardIds: [],
        proPack: false,
        proPackOpenedAt: null,
        createdAt: new Date('2026-12-28T00:01:00Z'),
      },
    ] as never);
    const body = await (await GET()).json();
    expect(body.notifications[0].detail).toBe('You won 300 WikiCoins.');
  });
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
    const result = await (await GET()).json();
    expect(result.notifications).toContainEqual(
      expect.objectContaining({
        kind: 'guild_gift',
        href: '/collection',
        title: 'maya gifted you a card',
      }),
    );
  });

  it('still tells the player when the giver is not known', async () => {
    const result = await (await GET()).json();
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
  const result = await (await GET()).json();
  const ready = result.notifications.filter(
    (item: { kind: string }) => item.kind === 'achievement_ready',
  );
  expect(ready).toEqual([
    expect.objectContaining({
      id: 'achievement_ready:ua1',
      title: 'Achievement unlocked: Duelist',
      href: '/achievements',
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
  const result = await (await GET()).json();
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
  const result = await (await GET()).json();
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
      { id: 'u-rival', username: 'OldName', deck: [{}] },
      { id: 'u-me', username: 'Me', deck: [{}] },
    ];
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
        return Promise.resolve([
          { ...names, id: 'b-lost', updatedAt: at, state: { players, winnerId: 'u-rival' } },
        ]);
      if (status === 'pending') return Promise.resolve([]);
      return Promise.resolve([
        {
          ...names,
          id: 'b-mine',
          status: 'active',
          updatedAt: at,
          state: { players, turnUserId: 'u-rival', pending: { attackerId: 'u-rival' } },
        },
        {
          ...names,
          id: 'b-theirs',
          status: 'active',
          updatedAt: at,
          state: { players, turnUserId: 'u-rival', pending: null },
        },
      ]);
    }) as never);
    const body = (await (await GET()).json()) as {
      notifications: Array<{ id: string; title: string; detail: string }>;
    };
    expect(body.notifications.map(({ id, title }) => [id, title])).toEqual([
      ['battle_turn:b-mine', 'Your turn against Rival'],
      ['battle_over:b-lost', 'You lost against Rival'],
    ]);
    expect(body.notifications[0]!.detail).toContain('Answer the quiz');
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
    const body = (await (await GET()).json()) as {
      notifications: Array<{ id: string; title: string }>;
    };
    expect(body.notifications).toHaveLength(30);
    expect(body.notifications[0]!.title).toBe('Card 0 did not sell');
    expect(body.notifications.at(-1)!.id).toBe('message:u-pal');
  });
});
