/**
 * lib/server/trades.test.ts
 * ---------------------------------------------------------------------------
 * Engine tests for the trade lifecycle race guards: the terminal stamp is
 * conditional on PENDING, so a concurrent answer wins instead of
 * double-applying. A lost race reports `not_pending` and rolls the
 * attempt's moves back with it.
 *
 * The transaction body runs against a fake tx (no live database); what
 * this pins is the guard contract, not Prisma itself.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { counterTrade, createTrade, listTrades, respondTrade } from './trades';
import type { TradeProposalInput } from '@/lib/trades';

vi.mock('server-only', () => ({}));

vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: vi.fn(),
    trade: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
    },
    auction: { findMany: vi.fn(), updateMany: vi.fn() },
    userCard: { updateMany: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    profileWishlist: { findMany: vi.fn() },
    user: { updateMany: vi.fn(), update: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
    tradeCard: { findMany: vi.fn() },
    friendship: { findFirst: vi.fn() },
  };
  return {
    prisma: {
      ...tx,
      $transaction: (callback: (tx: unknown) => unknown) => callback(tx),
    },
  };
});

import { prisma } from '@/lib/prisma';

const mockedFind = vi.mocked(prisma.trade.findUnique);
const mockedStamp = vi.mocked(prisma.trade.updateMany);
const mockedAuctions = vi.mocked(prisma.auction.findMany);
const mockedMoves = vi.mocked(prisma.userCard.updateMany);
const mockedRivals = vi.mocked(prisma.tradeCard.findMany);
const mockedAuctionCancel = vi.mocked(prisma.auction.updateMany);
const mockedCreate = vi.mocked(prisma.trade.create);
const mockedUser = vi.mocked(prisma.user.findUnique);
const mockedCopies = vi.mocked(prisma.userCard.findMany);

function pendingTrade() {
  return {
    id: 't-1',
    status: 'PENDING',
    senderId: 'u-sender',
    receiverId: 'u-me',
    senderCoins: 0,
    receiverCoins: 0,
    createdAt: new Date(),
    offeredCards: [
      {
        userCardId: 'copy-a',
        side: 'SENDER',
        userCard: {
          id: 'copy-a',
          userId: 'u-sender',
          cardId: 'card-a',
          isFavorite: false,
          card: { id: 'card-a', rarity: 'RARE' },
        },
      },
      {
        userCardId: 'copy-b',
        side: 'RECEIVER',
        userCard: {
          id: 'copy-b',
          userId: 'u-me',
          cardId: 'card-b',
          isFavorite: false,
          card: { id: 'card-b', rarity: 'RARE' },
        },
      },
    ],
  } as never;
}

/** Everyone in a trade: players for a month with a verified email, unless told otherwise. */
function players(overrides: Record<string, unknown>) {
  vi.mocked(prisma.user.findMany).mockImplementation((({
    where,
  }: {
    where: { id: { in: string[] } };
  }) =>
    Promise.resolve(
      where.id.in.map((id) => ({
        id,
        isBot: false,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
        ...overrides,
      })),
    )) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  mockedFind.mockResolvedValue(pendingTrade());
  mockedMoves.mockResolvedValue({ count: 1 });
  mockedAuctions.mockResolvedValue([]);
  mockedRivals.mockResolvedValue([]);
  mockedAuctionCancel.mockResolvedValue({ count: 0 });
  vi.mocked(prisma.trade.count).mockResolvedValue(0);
  vi.mocked(prisma.trade.findMany).mockResolvedValue([]);
  players({});
  vi.mocked(prisma.friendship.findFirst).mockResolvedValue({ id: 'f-1' } as never);
});

describe('respondTrade race guards', () => {
  it('leaves a pending swap in place while a fielded copy is in battle', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ id: 'battle' }]);

    expect(await respondTrade('u-me', 't-1', 'ACCEPT')).toEqual({
      kind: 'battle_locked',
      userCardId: 'copy-a',
    });
    expect(mockedMoves).not.toHaveBeenCalled();
    expect(mockedStamp).not.toHaveBeenCalled();
  });

  it('accepts cleanly when the stamp lands', async () => {
    mockedStamp.mockResolvedValue({ count: 1 });
    const result = await respondTrade('u-me', 't-1', 'ACCEPT');
    expect(result).toEqual({
      kind: 'ok',
      tradeId: 't-1',
      status: 'ACCEPTED',
      invalidatedTrades: 0,
      invalidatedAuctions: 0,
    });
    expect(mockedStamp).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 't-1', status: 'PENDING' } }),
    );
    expect(mockedMoves).toHaveBeenCalledTimes(2);
  });

  it('guards every transfer against a different owner, a new favorite, or auction escrow', async () => {
    mockedStamp.mockResolvedValue({ count: 1 });
    await respondTrade('u-me', 't-1', 'ACCEPT');
    expect(mockedMoves).toHaveBeenCalledWith({
      where: { id: 'copy-a', userId: 'u-sender', isFavorite: false, inAuction: false },
      data: { userId: 'u-me', tags: [] },
    });
    expect(mockedMoves).toHaveBeenCalledWith({
      where: { id: 'copy-b', userId: 'u-me', isFavorite: false, inAuction: false },
      data: { userId: 'u-sender', tags: [] },
    });
  });

  it('aborts before any coin movement or terminal stamp if a copy changed', async () => {
    mockedMoves.mockResolvedValueOnce({ count: 0 });
    expect(await respondTrade('u-me', 't-1', 'ACCEPT')).toEqual({
      kind: 'stale',
      userCardId: 'copy-a',
    });
    expect(mockedStamp).not.toHaveBeenCalled();
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('reports not_pending when a rival answer wins the race', async () => {
    mockedStamp.mockResolvedValue({ count: 0 });
    const result = await respondTrade('u-me', 't-1', 'ACCEPT');
    expect(result).toEqual({ kind: 'not_pending' });
  });

  it('names the favorite that blocks an accept instead of a generic change', async () => {
    const trade = pendingTrade() as unknown as {
      offeredCards: Array<{ userCard: { isFavorite: boolean } }>;
    };
    trade.offeredCards[1]!.userCard.isFavorite = true;
    mockedFind.mockResolvedValue(trade as never);
    expect(await respondTrade('u-me', 't-1', 'ACCEPT')).toEqual({
      kind: 'favorite',
      userCardId: 'copy-b',
      side: 'RECEIVER',
    });
    expect(mockedMoves).not.toHaveBeenCalled();
    expect(mockedStamp).not.toHaveBeenCalled();
  });

  it('still accepts an offer sent long ago: offers no longer expire', async () => {
    const old = { ...(pendingTrade() as object), createdAt: new Date('2020-01-01T00:00:00Z') };
    mockedFind.mockResolvedValue(old as never);
    mockedStamp.mockResolvedValue({ count: 1 });
    expect(await respondTrade('u-me', 't-1', 'ACCEPT')).toMatchObject({
      kind: 'ok',
      status: 'ACCEPTED',
    });
    expect(mockedMoves).toHaveBeenCalledTimes(2);
  });

  it('rejects through the same conditional stamp', async () => {
    mockedStamp.mockResolvedValue({ count: 1 });
    const result = await respondTrade('u-me', 't-1', 'REJECT');
    expect(result).toMatchObject({ kind: 'ok', status: 'REJECTED' });
  });
});

describe('counterTrade', () => {
  function counterInput(overrides: Partial<TradeProposalInput> = {}): TradeProposalInput {
    return {
      receiverId: 'u-sender',
      senderCardIds: ['copy-b'],
      receiverCardIds: [],
      senderNote: null,
      senderCoins: 0,
      receiverCoins: 0,
      ...overrides,
    };
  }

  beforeEach(() => {
    mockedFind.mockResolvedValue({
      id: 't-1',
      status: 'PENDING',
      senderId: 'u-sender',
      receiverId: 'u-me',
    } as never);
    mockedStamp.mockResolvedValue({ count: 1 });
    mockedCopies.mockResolvedValue([
      {
        id: 'copy-b',
        userId: 'u-me',
        cardId: 'card-b',
        inAuction: false,
        card: { id: 'card-b', rarity: 'RARE' },
      },
    ] as never);
    mockedCreate.mockResolvedValue({ id: 't-2' } as never);
    // One field set covers both lookups `createTradeInTx` makes through
    // this mock: the receiver-exists check (`id`) and, when senderCoins is
    // set, the sender's balance check (`coins`).
    mockedUser.mockResolvedValue({ id: 'u-sender', coins: 1000 } as never);
  });

  it('creates the replacement and leaves the original rejected on success', async () => {
    const result = await counterTrade('u-me', 't-1', counterInput());
    expect(result).toEqual({ kind: 'ok', trade: { id: 't-2' } });
    expect(mockedStamp).toHaveBeenCalledOnce();
    expect(mockedCreate).toHaveBeenCalledOnce();
  });

  // Regression test: createTradeInTx reports most proposal failures (a
  // stale/non-owned copy, an auction-locked copy, a self-trade...) as a
  // plain return value rather than a thrown error. Before the fix,
  // counterTrade returned that failure to the caller but the original
  // trade's REJECTED stamp - written just before, in the same
  // transaction - still committed, since only a thrown error rolls a
  // transaction back. The sender's pending offer vanished for nothing.
  it('does not report the original trade as rejected when the replacement fails to create', async () => {
    mockedCopies.mockResolvedValue([
      { id: 'copy-b', userId: 'someone-else', cardId: 'card-b', inAuction: false },
    ] as never);

    const result = await counterTrade('u-me', 't-1', counterInput());

    expect(result).toEqual({ kind: 'not_owned', userCardId: 'copy-b', side: 'SENDER' });
    expect(mockedCreate).not.toHaveBeenCalled();
    // The real guarantee: in a live transaction, this `not_owned` must have
    // been thrown rather than returned, or the REJECTED stamp above would
    // have committed on its own. The caller-facing result above is the
    // observable half of that contract from outside the transaction.
  });

  it('reports insufficient funds without losing the original trade to a bad counter-offer', async () => {
    mockedUser.mockResolvedValue({ id: 'u-sender', coins: 0 } as never);

    const result = await counterTrade('u-me', 't-1', counterInput({ senderCoins: 500 }));

    expect(result).toEqual({ kind: 'insufficient_funds', side: 'SENDER' });
    expect(mockedCreate).not.toHaveBeenCalled();
  });
});

describe('friends only', () => {
  function offer(): TradeProposalInput {
    return {
      receiverId: 'u-other',
      senderCardIds: [],
      receiverCardIds: [],
      senderNote: null,
      senderCoins: 0,
      receiverCoins: 0,
    };
  }

  beforeEach(() => {
    mockedUser.mockResolvedValue({
      id: 'u-other',
      username: 'Other',
      isHouse: false,
      isBot: false,
      coins: 1000,
    } as never);
    mockedCopies.mockResolvedValue([] as never);
    mockedCreate.mockResolvedValue({ id: 't-9' } as never);
  });

  it('turns away an offer to a player who is not a friend', async () => {
    vi.mocked(prisma.friendship.findFirst).mockResolvedValue(null);
    expect(await createTrade('u-me', { ...offer(), senderCoins: 10 })).toEqual({
      kind: 'not_friends',
      username: 'Other',
    });
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('checks the friendship both ways', async () => {
    await createTrade('u-me', { ...offer(), senderCoins: 10 });
    expect(prisma.friendship.findFirst).toHaveBeenCalledWith({
      where: {
        status: 'ACCEPTED',
        OR: [
          { requesterId: 'u-me', addresseeId: 'u-other' },
          { requesterId: 'u-other', addresseeId: 'u-me' },
        ],
      },
      select: { id: true },
    });
  });

  it('turns away an offer to a suspended friend', async () => {
    mockedUser.mockResolvedValue({
      id: 'u-other',
      username: 'Other',
      isHouse: false,
      isBot: false,
      coins: 1000,
      suspendedAt: new Date(),
      suspendedUntil: null,
    } as never);
    expect(await createTrade('u-me', { ...offer(), senderCoins: 10 })).toEqual({
      kind: 'unavailable',
      username: 'Other',
    });
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('lets a friend through', async () => {
    const result = await createTrade('u-me', { ...offer(), senderCoins: 10 });
    expect(result).toEqual({ kind: 'ok', trade: { id: 't-9' } });
  });

  it('turns away a counter-offer once the two are no longer friends', async () => {
    vi.mocked(prisma.friendship.findFirst).mockResolvedValue(null);
    mockedStamp.mockResolvedValue({ count: 1 });
    const result = await counterTrade('u-me', 't-1', {
      receiverId: 'u-sender',
      senderCardIds: [],
      receiverCardIds: [],
      senderNote: null,
      senderCoins: 10,
      receiverCoins: 0,
    });
    expect(result).toMatchObject({ kind: 'not_friends' });
    expect(mockedCreate).not.toHaveBeenCalled();
  });
});

describe('pending offer limits', () => {
  function offer(): TradeProposalInput {
    return {
      receiverId: 'u-pal',
      senderCardIds: [],
      receiverCardIds: [],
      senderNote: null,
      senderCoins: 0,
      receiverCoins: 0,
    };
  }

  beforeEach(() => {
    mockedUser.mockResolvedValue({
      id: 'u-pal',
      username: 'Pal',
      isHouse: false,
      isBot: false,
    } as never);
    mockedCopies.mockResolvedValue([] as never);
    mockedCreate.mockResolvedValue({ id: 't-new' } as never);
  });

  it('refuses a fourth waiting offer to the same player', async () => {
    vi.mocked(prisma.trade.count).mockResolvedValueOnce(3).mockResolvedValueOnce(3);
    expect(await createTrade('u-me', offer())).toEqual({
      kind: 'too_many_pending',
      scope: 'player',
      username: 'Pal',
    });
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('refuses a new offer once twenty are waiting overall', async () => {
    vi.mocked(prisma.trade.count).mockResolvedValueOnce(0).mockResolvedValueOnce(20);
    expect(await createTrade('u-me', offer())).toEqual({
      kind: 'too_many_pending',
      scope: 'total',
      username: 'Pal',
    });
  });

  it('refuses the very same offer sent twice', async () => {
    const waiting = (ids: string[]) =>
      ({ offeredCards: ids.map((userCardId) => ({ userCardId })) }) as never;
    vi.mocked(prisma.trade.count).mockResolvedValue(1);
    vi.mocked(prisma.trade.findMany).mockResolvedValueOnce([waiting(['uc-1']), waiting([])]);
    expect(await createTrade('u-me', offer())).toEqual({
      kind: 'already_offered',
      username: 'Pal',
    });
    expect(mockedCreate).not.toHaveBeenCalled();

    vi.mocked(prisma.trade.findMany).mockResolvedValueOnce([waiting(['uc-1'])]);
    expect(await createTrade('u-me', offer())).toEqual({ kind: 'ok', trade: { id: 't-new' } });
  });

  it('lets an offer through under both limits', async () => {
    vi.mocked(prisma.trade.findMany).mockResolvedValueOnce([]);
    vi.mocked(prisma.trade.count).mockResolvedValueOnce(2).mockResolvedValueOnce(19);
    expect(await createTrade('u-me', offer())).toEqual({ kind: 'ok', trade: { id: 't-new' } });
  });
});

describe('daily gift limit', () => {
  const coins = (senderCoins: number) =>
    ({ ...(pendingTrade() as object), senderCoins, offeredCards: [] }) as never;
  const given = (senderCoins: number) => ({
    senderId: 'u-sender',
    receiverId: 'someone',
    senderCoins,
    receiverCoins: 0,
    offeredCards: [],
  });

  beforeEach(() => {
    mockedStamp.mockResolvedValue({ count: 1 });
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 1 });
  });

  it('leaves an offer waiting when accepting it would pass the limit', async () => {
    mockedFind.mockResolvedValue(coins(600));
    vi.mocked(prisma.trade.findMany).mockResolvedValue([given(500)] as never);
    expect(await respondTrade('u-me', 't-1', 'ACCEPT')).toMatchObject({
      kind: 'gift_limit',
      refusal: { giverId: 'u-sender', whose: 'giver', left: 500 },
    });
    expect(mockedStamp).not.toHaveBeenCalled();
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('accepts a gift within the limit', async () => {
    mockedFind.mockResolvedValue(coins(500));
    vi.mocked(prisma.trade.findMany).mockResolvedValue([given(500)] as never);
    expect(await respondTrade('u-me', 't-1', 'ACCEPT')).toMatchObject({ kind: 'ok' });
  });

  it('always lets a player say no', async () => {
    mockedFind.mockResolvedValue(coins(50_000));
    expect(await respondTrade('u-me', 't-1', 'REJECT')).toMatchObject({ kind: 'ok' });
  });

  it('tells a recent account before it sends a large gift', async () => {
    players({ createdAt: new Date() });
    mockedUser.mockResolvedValue({ id: 'u-pal', username: 'Pal', coins: 1000 } as never);
    mockedCopies.mockResolvedValue([] as never);
    const offer = {
      receiverId: 'u-pal',
      senderCardIds: [],
      receiverCardIds: [],
      senderNote: null,
      senderCoins: 300,
      receiverCoins: 0,
    };
    expect(await createTrade('u-me', offer)).toMatchObject({
      kind: 'gift_limit',
      username: 'Pal',
      refusal: { recent: true, limit: 200 },
    });
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('leaves trades with a player run by the game alone', async () => {
    players({ isBot: true });
    mockedFind.mockResolvedValue(coins(3_000));
    expect(await respondTrade('u-me', 't-1', 'ACCEPT')).toMatchObject({ kind: 'ok' });
  });
});

describe('listTrades', () => {
  function row(id: string, senderId: string, receiverId: string) {
    const card = (cardId: string) => ({
      id: cardId,
      wikiTitle: cardId,
      displayTitle: cardId,
      snippet: '',
      imageUrl: null,
      customImageUrl: null,
      rarity: 'RARE',
      atk: 10,
      def: 10,
      pageviews: 0,
      isSensitive: false,
    });
    return {
      id,
      status: 'PENDING',
      sender: { id: senderId, username: senderId },
      receiver: { id: receiverId, username: receiverId },
      senderNote: null,
      receiverNote: null,
      senderCoins: 0,
      receiverCoins: 0,
      createdAt: new Date('2026-12-18T00:00:00Z'),
      resolvedAt: null,
      offeredCards: [
        { userCardId: `${id}-s`, side: 'SENDER', userCard: { card: card(`${id}-card-s`) } },
        { userCardId: `${id}-r`, side: 'RECEIVER', userCard: { card: card(`${id}-card-r`) } },
      ],
    };
  }

  it('marks only the cards the player would receive with owned copies and wishlist', async () => {
    mockedStamp.mockResolvedValue({ count: 0 });
    vi.mocked(prisma.trade.findMany)
      .mockResolvedValueOnce([row('in', 'u-pal', 'u-me')] as never)
      .mockResolvedValueOnce([row('out', 'u-me', 'u-pal')] as never)
      .mockResolvedValueOnce([] as never);
    vi.mocked(prisma.userCard.groupBy).mockResolvedValue([
      { cardId: 'in-card-s', _count: { _all: 2 } },
    ] as never);
    vi.mocked(prisma.profileWishlist.findMany).mockResolvedValue([
      { cardId: 'out-card-r' },
    ] as never);

    const result = await listTrades('u-me');

    const incoming = result.incoming[0]!.offeredCards;
    expect(incoming.find((slot) => slot.side === 'SENDER')?.forYou).toEqual({
      owned: 2,
      onWishlist: false,
    });
    expect(incoming.find((slot) => slot.side === 'RECEIVER')?.forYou).toBeUndefined();
    const outgoing = result.outgoing[0]!.offeredCards;
    expect(outgoing.find((slot) => slot.side === 'RECEIVER')?.forYou).toEqual({
      owned: 0,
      onWishlist: true,
    });
    expect(outgoing.find((slot) => slot.side === 'SENDER')?.forYou).toBeUndefined();
  });

  it('still lists an offer when one of its cards was discarded during the read', async () => {
    mockedStamp.mockResolvedValue({ count: 0 });
    const offer = row('in', 'u-pal', 'u-me');
    offer.offeredCards[1] = { ...offer.offeredCards[1]!, userCard: null as never };
    vi.mocked(prisma.trade.findMany)
      .mockResolvedValueOnce([offer] as never)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([] as never);
    vi.mocked(prisma.userCard.groupBy).mockResolvedValue([] as never);
    vi.mocked(prisma.profileWishlist.findMany).mockResolvedValue([] as never);

    const result = await listTrades('u-me');

    expect(result.incoming[0]!.offeredCards.map((slot) => slot.userCardId)).toEqual(['in-s']);
  });
});
