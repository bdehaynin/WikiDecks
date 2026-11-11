/**
 * lib/server/dusting.ts
 * ---------------------------------------------------------------------------
 * Recycling ("dusting") an owned copy for coins.
 *
 * One Prisma transaction: ownership and lock checks, copy deletion, and the
 * coin credit. The credit is a flat `DUST_COINS` per copy (see
 * `lib/card-details.ts`) - dusting is a junk valve for duplicates, not an
 * economy lever, so rarity never enters the payout.
 *
 * ## Favorites and committed copies cannot be dusted
 *
 * Favorite copies are protected until unfavorited. Copies backing an ACTIVE
 * auction, pinned in a PENDING trade, or fielded in an active battle are also
 * refused with `locked` - deleting them would strand escrow or break a match.
 */

import { prisma } from '@/lib/prisma';
import { DUST_COINS } from '../card-details';
import { TRADE_PENDING } from '../trades';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';

export type DustResult =
  | { kind: 'ok'; userCardId: string; coinsCredited: number; coins: number }
  | { kind: 'not_found' }
  | { kind: 'locked'; reason: 'IN_AUCTION' | 'IN_TRADE' | 'IN_BATTLE' | 'FAVORITE' };

export async function dustUserCard(userId: string, userCardId: string): Promise<DustResult> {
  return prisma.$transaction(async (tx) => {
    await lockUserCardRows(tx, [userCardId]);
    const copy = await tx.userCard.findUnique({
      where: { id: userCardId },
      select: { id: true, userId: true, inAuction: true, isFavorite: true },
    });
    if (!copy || copy.userId !== userId) return { kind: 'not_found' } as const;
    if (copy.isFavorite) return { kind: 'locked', reason: 'FAVORITE' } as const;

    if (copy.inAuction) return { kind: 'locked', reason: 'IN_AUCTION' } as const;
    if (await hasBattleLockedCopy(tx, [userCardId])) {
      return { kind: 'locked', reason: 'IN_BATTLE' } as const;
    }
    const liveAuction = await tx.auction.findFirst({
      where: { userCardId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (liveAuction) return { kind: 'locked', reason: 'IN_AUCTION' } as const;

    const pendingTrade = await tx.tradeCard.findFirst({
      where: { userCardId, trade: { status: TRADE_PENDING } },
      select: { id: true },
    });
    if (pendingTrade) return { kind: 'locked', reason: 'IN_TRADE' } as const;

    await tx.userCard.delete({ where: { id: userCardId } });
    const updated = await tx.user.update({
      where: { id: userId },
      data: { coins: { increment: DUST_COINS } },
      select: { coins: true },
    });

    return {
      kind: 'ok',
      userCardId,
      coinsCredited: DUST_COINS,
      coins: updated.coins,
    } as const;
  });
}
