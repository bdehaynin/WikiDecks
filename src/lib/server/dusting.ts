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
 * ## Locked copies cannot be dusted
 *
 * Copies backing an ACTIVE auction (explicit `inAuction` flag or a live row
 * as a safety net) and copies pinned in a PENDING trade are refused with
 * `locked`. Favorited copies are refused with `favorited`: the star is a
 * lock against accidental loss. Deleting any of them would strand someone
 * else's escrow, break a proposal the receiver is about to accept, or
 * destroy a card the player explicitly protected.
 */

import { prisma } from '@/lib/prisma';
import { DUST_COINS } from '../card-details';
import { TRADE_PENDING } from '../trades';

export type DustResult =
  | { kind: 'ok'; userCardId: string; coinsCredited: number; coins: number }
  | { kind: 'not_found' }
  | { kind: 'favorited' }
  | { kind: 'locked'; reason: 'IN_AUCTION' | 'IN_TRADE' };

export async function dustUserCard(userId: string, userCardId: string): Promise<DustResult> {
  return prisma.$transaction(async (tx) => {
    const copy = await tx.userCard.findUnique({
      where: { id: userCardId },
      select: { id: true, userId: true, inAuction: true, isFavorite: true },
    });
    if (!copy || copy.userId !== userId) return { kind: 'not_found' } as const;

    if (copy.isFavorite) return { kind: 'favorited' } as const;
    if (copy.inAuction) return { kind: 'locked', reason: 'IN_AUCTION' } as const;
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
