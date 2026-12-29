/**
 * lib/server/transfers.ts
 * ---------------------------------------------------------------------------
 * The last month's exchanges between players, read for `/admin/transfers`.
 * Players run by the game are left out: they only take fair offers.
 */

import { prisma } from '@/lib/prisma';
import type { RarityTier } from '@/lib/scoring';
import { SIGNAL_DAYS, transferSignals, type TransferSignal } from '@/lib/transfer-signals';
import { giftOfTrade, TRADE_STAKES_SELECT } from './fair-play';

const DAY_MS = 86_400_000;

export interface SignalPlayer {
  id: string;
  username: string;
  createdAt: Date;
}

export async function arrangedTransfers(
  now = new Date(),
): Promise<Array<{ players: SignalPlayer[]; reasons: TransferSignal['reasons'] }>> {
  const since = new Date(now.getTime() - SIGNAL_DAYS * DAY_MS);
  const human = { isBot: false, isHouse: false };
  const [trades, sales, battles] = await Promise.all([
    prisma.trade.findMany({
      where: { status: 'ACCEPTED', resolvedAt: { gte: since }, sender: human, receiver: human },
      orderBy: { resolvedAt: 'asc' },
      select: {
        ...TRADE_STAKES_SELECT,
        resolvedAt: true,
        sender: { select: { createdAt: true } },
        receiver: { select: { createdAt: true } },
        offeredCards: {
          select: {
            side: true,
            userCardId: true,
            userCard: { select: { card: { select: { id: true, rarity: true } } } },
          },
        },
      },
    }),
    prisma.auction.findMany({
      where: {
        status: 'COMPLETED',
        updatedAt: { gte: since },
        seller: human,
        highestBidder: human,
      },
      select: {
        userCardId: true,
        sellerId: true,
        highestBidderId: true,
        currentBid: true,
        updatedAt: true,
        card: { select: { rarity: true } },
      },
    }),
    prisma.wikiBattle.groupBy({
      by: ['challengerId', 'opponentId'],
      where: { counted: true, updatedAt: { gte: since }, challenger: human, opponent: human },
      _count: { _all: true },
    }),
  ]);

  const moves = [
    ...trades.flatMap((trade) =>
      trade.offeredCards.map(({ side, userCardId }) => ({
        copyId: userCardId,
        from: side === 'RECEIVER' ? trade.receiverId : trade.senderId,
        to: side === 'RECEIVER' ? trade.senderId : trade.receiverId,
        at: trade.resolvedAt!.getTime(),
      })),
    ),
    ...sales.flatMap((sale) =>
      sale.userCardId
        ? [
            {
              copyId: sale.userCardId,
              from: sale.sellerId,
              to: sale.highestBidderId!,
              at: sale.updatedAt.getTime(),
            },
          ]
        : [],
    ),
  ].sort((a, b) => a.at - b.at);

  const signals = transferSignals({
    gifts: trades.flatMap((trade) => {
      const gift = giftOfTrade(trade);
      if (!gift) return [];
      const giver = gift.giverId === trade.senderId ? trade.sender : trade.receiver;
      return [{ ...gift, newGiver: giver.createdAt >= since }];
    }),
    sales: sales.map((sale) => ({
      sellerId: sale.sellerId,
      buyerId: sale.highestBidderId!,
      rarity: sale.card.rarity as RarityTier,
      price: sale.currentBid,
    })),
    battles: battles.map((pair) => ({
      a: pair.challengerId,
      b: pair.opponentId,
      count: pair._count._all,
    })),
    moves,
  });

  const players = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: signals.flatMap((signal) => signal.playerIds) } },
        select: { id: true, username: true, createdAt: true },
      })
    ).map((player) => [player.id, player]),
  );
  return signals.map(({ playerIds, reasons }) => ({
    players: playerIds.flatMap((id) => players.get(id) ?? []),
    reasons,
  }));
}
