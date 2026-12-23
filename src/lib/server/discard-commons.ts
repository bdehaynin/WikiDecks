import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { DUST_COINS } from '@/lib/card-details';
import { TRADE_PENDING } from '@/lib/trades';
import { tacticalDuelLiveSince } from './battle-copy-lock';
import { retryOnConflict } from './transaction-errors';

async function eligibleWhere(tx: Prisma.TransactionClient, userId: string, before: Date) {
  const battles = await tx.tacticalDuel.findMany({
    where: {
      status: 'ACTIVE',
      updatedAt: { gt: tacticalDuelLiveSince() },
      OR: [{ challengerId: userId }, { opponentId: userId }],
    },
    select: { challengerDeck: true, opponentDeck: true },
  });
  // Copies fielded in a Wiki Battle or a Wiki Party are locked the same way
  // as tactical duels (see battle-copy-lock.ts), and copies pinned to the
  // profile showcase would silently leave an empty slot if dusted.
  const referenced = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT DISTINCT x AS "id" FROM "wiki_battles", unnest("cardIds") AS x
    WHERE "status" IN ('deck_selection', 'active') AND "expiresAt" > CURRENT_TIMESTAMP
      AND x IN (SELECT "id" FROM "user_cards" WHERE "userId" = ${userId})
    UNION
    SELECT DISTINCT x AS "id" FROM "wiki_parties", unnest("cardIds") AS x
    WHERE "status" IN ('lobby', 'question', 'reveal') AND "expiresAt" > CURRENT_TIMESTAMP
      AND x IN (SELECT "id" FROM "user_cards" WHERE "userId" = ${userId})
  `);
  const owner = await tx.user.findUnique({
    where: { id: userId },
    select: { showcaseCards: true },
  });
  const fielded = [
    ...battles.flatMap((battle) => [...battle.challengerDeck, ...battle.opponentDeck]),
    ...referenced.map((row) => row.id),
    ...(owner?.showcaseCards ?? []).filter(Boolean),
  ];
  return {
    userId,
    acquiredAt: { lte: before },
    isFavorite: false,
    isShiny: false,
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
  return retryOnConflict(() =>
    prisma.$transaction(
      async (tx) => {
        // Same row-lock order as auctions, trades and battle starts. No per-card
        // requests or giant IN list; coin credit and deletion commit together.
        await tx.$queryRaw(Prisma.sql`
      SELECT uc."id" FROM "user_cards" uc JOIN "cards" c ON c."id" = uc."cardId"
      WHERE uc."userId" = ${userId} AND uc."acquiredAt" <= ${before}
        AND uc."isFavorite" = false AND uc."isShiny" = false AND c."rarity" = 'COMMON'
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
        return {
          kind: 'ok' as const,
          discarded: removed.count,
          coinsCredited,
          coins: player.coins,
        };
      },
      // A large collection takes longer than the usual five seconds allow.
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 },
    ),
  );
}
