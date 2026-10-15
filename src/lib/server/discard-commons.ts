import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { DUST_COINS } from '@/lib/card-details';
import { TRADE_PENDING } from '@/lib/trades';

async function eligibleWhere(tx: Prisma.TransactionClient, userId: string, before: Date) {
  const battles = await tx.tacticalDuel.findMany({
    where: { status: 'ACTIVE', OR: [{ challengerId: userId }, { opponentId: userId }] },
    select: { challengerDeck: true, opponentDeck: true },
  });
  const fielded = battles.flatMap((battle) => [...battle.challengerDeck, ...battle.opponentDeck]);
  return {
    userId,
    acquiredAt: { lte: before },
    isFavorite: false,
    inAuction: false,
    card: { rarity: 'COMMON' as const },
    ...(fielded.length ? { id: { notIn: fielded } } : {}),
    auctions: { none: { status: 'ACTIVE' } },
    tradeCards: { none: { trade: { status: TRADE_PENDING } } },
    roomSeats: {
      none: { OR: [{ room: { status: 'ACTIVE' } }, { ready: true, room: { status: 'LOBBY' } }] },
    },
  } satisfies Prisma.UserCardWhereInput;
}

export async function previewCommonDiscard(userId: string) {
  const before = new Date();
  const count = await prisma.$transaction(async (tx) =>
    tx.userCard.count({ where: await eligibleWhere(tx, userId, before) }),
  );
  return { count, coinsCredited: count * DUST_COINS, before: before.toISOString() };
}

export async function discardCommonCards(userId: string, before: Date, maxCount: number) {
  return prisma.$transaction(
    async (tx) => {
      // Same row-lock order as auctions, trades and battle starts. No per-card
      // requests or giant IN list; coin credit and deletion commit together.
      await tx.$queryRaw(Prisma.sql`
      SELECT uc."id" FROM "user_cards" uc JOIN "cards" c ON c."id" = uc."cardId"
      WHERE uc."userId" = ${userId} AND uc."acquiredAt" <= ${before}
        AND uc."isFavorite" = false AND c."rarity" = 'COMMON'
      ORDER BY uc."id" FOR UPDATE OF uc
    `);
      const where = await eligibleWhere(tx, userId, before);
      const count = await tx.userCard.count({ where });
      if (count > maxCount) return { kind: 'changed' as const };
      const removed = await tx.userCard.deleteMany({ where });
      const coinsCredited = removed.count * DUST_COINS;
      const player = await tx.user.update({
        where: { id: userId },
        data: { coins: { increment: coinsCredited } },
        select: { coins: true },
      });
      return { kind: 'ok' as const, discarded: removed.count, coinsCredited, coins: player.coins };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}
