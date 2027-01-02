/**
 * lib/server/dusting.ts
 * ---------------------------------------------------------------------------
 * Recycling ("dusting") an owned copy for coins.
 *
 * One Prisma transaction: ownership and lock checks, copy deletion, and the
 * coin credit. The credit depends on the card's rarity (`dustValue` in
 * `lib/card-details.ts`): 1 coin for a Common up to 100 for a Legendary,
 * always far below what a pack of that rarity costs.
 *
 * ## Favorites and committed copies cannot be dusted
 *
 * Favorite and showcase copies are protected until taken off. Copies backing an ACTIVE
 * auction, pinned in a PENDING trade, or fielded in an active battle are also
 * refused with `locked` - deleting them would strand escrow or break a match.
 */

import { coinReason } from '@/lib/coin-ledger';
import { dustValue } from '../card-details';
import { TRADE_PENDING } from '../trades';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';
import { steadyTransaction } from '@/lib/server/steady-transaction';

export type DustResult =
  | { kind: 'ok'; userCardId: string; coinsCredited: number; coins: number }
  | { kind: 'not_found' }
  | { kind: 'locked'; reason: 'IN_AUCTION' | 'IN_TRADE' | 'IN_BATTLE' | 'FAVORITE' | 'SHOWCASE' };

export async function dustUserCard(userId: string, userCardId: string): Promise<DustResult> {
  return steadyTransaction(async (tx) => {
    await lockUserCardRows(tx, [userCardId]);
    const copy = await tx.userCard.findUnique({
      where: { id: userCardId },
      select: {
        id: true,
        userId: true,
        inAuction: true,
        isFavorite: true,
        user: { select: { showcaseCards: true } },
        card: { select: { rarity: true } },
      },
    });
    if (!copy || copy.userId !== userId) return { kind: 'not_found' } as const;
    if (copy.isFavorite) return { kind: 'locked', reason: 'FAVORITE' } as const;
    // It would leave a hole in the profile's showcase.
    if (copy.user.showcaseCards.includes(userCardId)) {
      return { kind: 'locked', reason: 'SHOWCASE' } as const;
    }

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

    const coinsCredited = dustValue(copy.card.rarity);
    await tx.userCard.delete({ where: { id: userCardId } });
    const updated = await tx.user.update({
      where: { id: userId },
      data: { coins: { increment: coinsCredited }, coinReason: coinReason('recycle', userCardId) },
      select: { coins: true },
    });

    return {
      kind: 'ok',
      userCardId,
      coinsCredited,
      coins: updated.coins,
    } as const;
  });
}
