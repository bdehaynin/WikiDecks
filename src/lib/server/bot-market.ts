/**
 * lib/server/bot-market.ts
 * ---------------------------------------------------------------------------
 * The one place players run by the game touch auction settlement: buying, at
 * the close, a player's lot that nobody bid on. Kept apart from
 * `lib/server/bots.ts` so settlement does not load the battle code. The rules
 * live in `lib/bots.ts`; nothing here runs unless `BOTS_ENABLED=1`.
 */

import { Prisma } from '@/generated/prisma/client';
import { coinReason } from '@/lib/coin-ledger';
import { botLastCallPrice, botsEnabledFlag, utcDayStart } from '@/lib/bots';
import type { RarityTier } from '@/lib/scoring';

type Tx = Prisma.TransactionClient;

function botsEnabled(): boolean {
  return botsEnabledFlag(process.env.BOTS_ENABLED);
}

/**
 * Inside settlement's transaction, for a player's lot closing with no bid:
 * pick a bot that buys it, debit the bot and return the price, or null.
 * The daily budget counts only these purchases: bots also bid on each
 * other's lots (bots.ts), and those bids must not use up the money kept for
 * players' unsold lots.
 */
export async function botLastCallBuy(
  tx: Tx,
  lot: {
    auctionId: string;
    sellerId: string;
    startingBid: number;
    rarity: RarityTier;
    cardId: string;
  },
  now: Date,
): Promise<{ botId: string; price: number } | null> {
  if (!botsEnabled()) return null;
  const dayStart = utcDayStart(now);
  const [today] = await tx.$queryRaw<Array<{ total: bigint; seller: bigint }>>(Prisma.sql`
    SELECT COALESCE(SUM(b.amount), 0)::bigint AS total,
      COUNT(*) FILTER (WHERE a."sellerId" = ${lot.sellerId})::bigint AS seller
    FROM bids b
    JOIN users u ON u.id = b."bidderId" AND u."isBot"
    JOIN auctions a ON a.id = b."auctionId"
    JOIN users s ON s.id = a."sellerId" AND NOT s."isBot"
    WHERE b."createdAt" >= ${dayStart}
  `);
  const price = botLastCallPrice({
    rarity: lot.rarity,
    cardId: lot.cardId,
    startingBid: lot.startingBid,
    spentToday: Number(today?.total ?? 0),
    boughtFromSellerToday: Number(today?.seller ?? 0),
  });
  if (price === null) return null;
  const [buyer] = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM users WHERE "isBot" AND coins >= ${price} ORDER BY random() LIMIT 1
  `);
  if (!buyer) return null;
  const debited = await tx.user.updateMany({
    where: { id: buyer.id, isBot: true, coins: { gte: price } },
    data: { coins: { decrement: price }, coinReason: coinReason('auction_bid', lot.auctionId) },
  });
  if (debited.count === 0) return null;
  await tx.bid.create({ data: { auctionId: lot.auctionId, bidderId: buyer.id, amount: price } });
  return { botId: buyer.id, price };
}
