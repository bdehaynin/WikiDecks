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

import { counterTrade, respondTrade } from './trades';

vi.mock('server-only', () => ({}));

vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: vi.fn(),
    tacticalDuel: { findFirst: vi.fn() },
    roomMember: { findFirst: vi.fn() },
    trade: { findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    auction: { findMany: vi.fn(), updateMany: vi.fn() },
    userCard: { updateMany: vi.fn(), findMany: vi.fn() },
    user: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    tradeCard: { findMany: vi.fn() },
  };
  return { prisma: { ...tx, $transaction: (callback: (tx: unknown) => unknown) => callback(tx) } };
});

import { prisma } from '@/lib/prisma';

const mockedFind = vi.mocked(prisma.trade.findUnique);
const mockedStamp = vi.mocked(prisma.trade.updateMany);
const mockedAuctions = vi.mocked(prisma.auction.findMany);
const mockedMoves = vi.mocked(prisma.userCard.updateMany);
const mockedRivals = vi.mocked(prisma.tradeCard.findMany);
const mockedAuctionCancel = vi.mocked(prisma.auction.updateMany);

function pendingTrade() {
  return {
    id: 't-1',
    status: 'PENDING',
    senderId: 'u-sender',
    receiverId: 'u-me',
    senderCoins: 0,
    receiverCoins: 0,
    offeredCards: [
      {
        userCardId: 'copy-a',
        side: 'SENDER',
        userCard: { id: 'copy-a', userId: 'u-sender', cardId: 'card-a', isFavorite: false },
      },
      {
        userCardId: 'copy-b',
        side: 'RECEIVER',
        userCard: { id: 'copy-b', userId: 'u-me', cardId: 'card-b', isFavorite: false },
      },
    ],
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  vi.mocked(prisma.tacticalDuel.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.roomMember.findFirst).mockResolvedValue(null);
  mockedFind.mockResolvedValue(pendingTrade());
  mockedMoves.mockResolvedValue({ count: 1 });
  mockedAuctions.mockResolvedValue([]);
  mockedRivals.mockResolvedValue([]);
  mockedAuctionCancel.mockResolvedValue({ count: 0 });
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u-sender', coins: 100 } as never);
  vi.mocked(prisma.userCard.findMany).mockResolvedValue([]);
  vi.mocked(prisma.trade.create).mockResolvedValue({ id: 'child-trade' } as never);
  vi.mocked(prisma.trade.updateMany).mockResolvedValue({ count: 1 });
});

describe('respondTrade race guards', () => {
  it('leaves a pending swap in place while a fielded copy is in battle', async () => {
    vi.mocked(prisma.tacticalDuel.findFirst).mockResolvedValue({ id: 'duel' } as never);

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
      data: { userId: 'u-me' },
    });
    expect(mockedMoves).toHaveBeenCalledWith({
      where: { id: 'copy-b', userId: 'u-me', isFavorite: false, inAuction: false },
      data: { userId: 'u-sender' },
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

  it('rejects through the same conditional stamp', async () => {
    mockedStamp.mockResolvedValue({ count: 1 });
    const result = await respondTrade('u-me', 't-1', 'REJECT');
    expect(result).toMatchObject({ kind: 'ok', status: 'REJECTED' });
  });
});

describe('counterTrade lifecycle', () => {
  it('keeps the original offer pending when the proposed counter contains a stale copy', async () => {
    const result = await counterTrade('u-me', 't-1', {
      receiverId: 'u-sender',
      senderCardIds: ['missing-copy'],
      receiverCardIds: [],
      senderNote: null,
      senderCoins: 0,
      receiverCoins: 0,
    });

    expect(result).toEqual({ kind: 'not_owned', userCardId: 'missing-copy', side: 'SENDER' });
    expect(mockedStamp).not.toHaveBeenCalled();
    expect(prisma.trade.create).not.toHaveBeenCalled();
  });

  it('creates a linked counter before marking the original offer countered', async () => {
    vi.mocked(prisma.userCard.findMany).mockResolvedValue([
      {
        id: 'copy-a',
        userId: 'u-sender',
        cardId: 'card-a',
        inAuction: false,
        isFavorite: false,
        isShiny: false,
        card: { atk: 120, def: 130, rarity: 'RARE' },
      },
      {
        id: 'copy-b',
        userId: 'u-me',
        cardId: 'card-b',
        inAuction: false,
        isFavorite: false,
        isShiny: true,
        card: { atk: 180, def: 160, rarity: 'SUPER_RARE' },
      },
    ] as never);

    const result = await counterTrade('u-me', 't-1', {
      receiverId: 'u-sender',
      senderCardIds: ['copy-b'],
      receiverCardIds: ['copy-a'],
      senderNote: null,
      senderCoins: 25,
      receiverCoins: 10,
    });

    expect(result).toEqual({ kind: 'ok', trade: { id: 'child-trade' } });
    expect(prisma.trade.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          parentTradeId: 't-1',
          offeredCards: {
            create: expect.arrayContaining([
              expect.objectContaining({
                userCardId: 'copy-b',
                snapshotAtk: 180,
                snapshotDef: 160,
                snapshotRarity: 'SUPER_RARE',
                snapshotIsShiny: true,
              }),
            ]),
          },
        }),
      }),
    );
    expect(prisma.trade.updateMany).toHaveBeenCalledWith({
      where: { id: 't-1', status: 'PENDING' },
      data: { status: 'COUNTERED', resolvedAt: expect.any(Date) },
    });
  });
});
