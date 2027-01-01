/**
 * lib/server/auctions.ts
 * ---------------------------------------------------------------------------
 * Database transactions behind the auction-house routes.
 *
 * Every function here owns exactly one Prisma transaction: the balance check
 * and the coin movement are the *same* statement wherever coins move (the
 * `UPDATE ... WHERE coins >= amount` pattern from the pack purchase route),
 * so concurrent bidders cannot both spend the same coins and concurrent
 * listings cannot overshoot the tier cap beyond the race window.
 */

import { coinReason } from '@/lib/coin-ledger';
import { bidLimit, saleCounts } from '@/lib/server/fair-play';
import { recordGuildActivity } from '@/lib/server/guild-activity';
import { after } from 'next/server';

import { formatWikicoins } from '@/lib/format';
import { pushPublicKey, sendWebPush } from '@/lib/server/web-push';
import { afterResponse } from '@/lib/server/after-response';
import { emailAuctionNotice, soldEmail } from '@/lib/server/email-notices';
import { auctionSearchPath, soldNoticeParts } from '@/lib/sale-notice';
import { wishlistAlertLimiter } from './shared-rate-limit';
import { prisma } from '@/lib/prisma';
import { linkWishlistCards } from '@/lib/server/wishlist-links';
import { bidCounts } from './page-counts';
import { isTransactionConflict, retryOnConflict } from './transaction-errors';
import type { CardVariant } from '@/lib/cards/variants';
import type { Prisma } from '@/generated/prisma/client';
import { limitsForUser, TIER_LIMITS } from '@/lib/pro';
import { computePower, RARITY_LABELS, type RarityTier } from '@/lib/scoring';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';

import {
  escrowMovement,
  isAuctionExpired,
  minNextBid,
  settleOutcome,
  SNIPE_EXTENSION_MS,
  SNIPE_WINDOW_MS,
  splitSale,
  type ListingInput,
} from '../auctions';
import { CARD_MOVED_NOTE, TRADE_PENDING } from '../trades';
import { botLastCallBuy } from './bot-market';
import { botsEnabledFlag } from '@/lib/bots';

/**
 * Thrown when a conditional stamp finds the auction already moved: a rival
 * bid, buyout or settlement won the race. The transaction rolls back, so
 * the caller reports a retryable outcome instead of double-applying.
 */
class AuctionRace extends Error {
  constructor() {
    super('AUCTION_RACE_LOST');
  }
}

/** Economy mutations are retried as a whole after Postgres conflicts. */
async function auctionTransaction<T>(
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return retryOnConflict(() => prisma.$transaction(run, { isolationLevel: 'Serializable' }));
}

/** Times a bid looks at the lot again because another one landed first. */
const BID_LOOKS = 7;

// ---------------------------------------------------------------------------
// Create listing
// ---------------------------------------------------------------------------

export type CreateListingResult =
  | {
      kind: 'ok';
      auction: {
        id: string;
        startingBid: number;
        buyoutPrice: number | null;
        expiresAt: Date;
        status: string;
      };
      cap: number;
    }
  | { kind: 'not_found' }
  | { kind: 'not_owned' }
  | { kind: 'battle_locked' }
  | { kind: 'favorite_locked' }
  | { kind: 'already_listed' }
  | { kind: 'capped'; cap: number; activeCount: number };

export async function createListing(
  sellerId: string,
  input: ListingInput,
): Promise<CreateListingResult> {
  // Predicate reads protect both the one-live-listing-per-copy rule and
  // the seller's active-listing cap. Retry after a rival insert commits so
  // its result becomes an ordinary already-listed/capped response.
  const result = await retryOnConflict(
    () =>
      prisma.$transaction(
        async (tx) => {
          await lockUserCardRows(tx, [input.userCardId]);
          if (await hasBattleLockedCopy(tx, [input.userCardId])) {
            return { kind: 'battle_locked' } as const;
          }
          const copy = await tx.userCard.findUnique({
            where: { id: input.userCardId },
            select: { id: true, userId: true, isFavorite: true, cardId: true },
          });
          if (!copy) return { kind: 'not_found' } as const;
          if (copy.userId !== sellerId) return { kind: 'not_owned' } as const;
          if (copy.isFavorite) return { kind: 'favorite_locked' } as const;

          const live = await tx.auction.findFirst({
            where: { userCardId: input.userCardId, status: 'ACTIVE' },
            select: { id: true },
          });
          if (live) return { kind: 'already_listed' } as const;

          const seller = await tx.user.findUnique({
            where: { id: sellerId },
            select: { subscriptionTier: true, subscriptionExpiresAt: true },
          });
          if (!seller) return { kind: 'not_found' } as const;

          const cap = limitsForUser(seller).maxActiveAuctions;
          const activeCount = await tx.auction.count({
            where: { sellerId, status: 'ACTIVE' },
          });
          if (activeCount >= cap) return { kind: 'capped', cap, activeCount } as const;

          const auction = await tx.auction.create({
            data: {
              userCardId: input.userCardId,
              cardId: copy.cardId,
              sellerId,
              startingBid: input.startingBid,
              // Buy now was retired on 2026-12-18: every lot is an auction.
              buyoutPrice: null,
              currentBid: 0,
              expiresAt: new Date(Date.now() + input.durationHours * 3_600_000),
            },
            select: {
              id: true,
              startingBid: true,
              buyoutPrice: true,
              expiresAt: true,
              status: true,
            },
          });
          // Escrow the copy: flagged while it backs a live listing, so trade
          // proposals and duplicate listings can reject it without a join.
          await tx.userCard.update({
            where: { id: input.userCardId },
            data: { inAuction: true },
          });
          return { kind: 'ok', auction, cap } as const;
        },
        { isolationLevel: 'Serializable' },
      ),
    { uniqueRace: true },
  );
  if (result.kind === 'ok') scheduleWishlistAlerts(result.auction.id);
  return result;
}

// ---------------------------------------------------------------------------
// Wishlist alerts
// ---------------------------------------------------------------------------

/** Most players alerted for one listing; the bell still lists it for everyone. */
const WISHLIST_ALERT_CAP = 200;

/**
 * Pushes "a card you want is up for auction" to every player who wishlisted
 * the listed article with alerts on (`ProfileWishlist.notify`), except the
 * seller. Returns how many players were alerted. The bell feed shows the
 * same listings, so a player without push still finds out.
 */
export async function notifyWishlisters(auctionId: string): Promise<number> {
  if (!pushPublicKey()) return 0;
  const auction = await prisma.auction.findUnique({
    where: { id: auctionId },
    select: {
      sellerId: true,
      startingBid: true,
      buyoutPrice: true,
      status: true,
      cardId: true,
      card: { select: { displayTitle: true, wikiTitle: true } },
    },
  });
  if (!auction || auction.status !== 'ACTIVE') return 0;
  // Listing, cancelling and listing again must not ring the same phones each time.
  const pace = await wishlistAlertLimiter.attempt(`${auction.sellerId}:${auction.cardId}`);
  if (!pace.allowed) return 0;
  // A set's bulk add stores wishes by title; link them to this card first so
  // players who wished for it before it was minted hear about it too.
  await linkWishlistCards({ wikiTitle: auction.card.wikiTitle }).catch((error: unknown) => {
    console.warn('[auctions] wishlist linking failed', auctionId, error);
  });
  const wanters = await prisma.profileWishlist.findMany({
    where: { cardId: auction.cardId, notify: true, userId: { not: auction.sellerId } },
    select: { userId: true },
    take: WISHLIST_ALERT_CAP,
  });
  const title = auction.card.displayTitle;
  const price = `It's on your wishlist. Bids start at ${formatWikicoins(auction.startingBid)}.`;
  for (let i = 0; i < wanters.length; i += 20) {
    await Promise.all(
      wanters.slice(i, i + 20).map((wanter) =>
        sendWebPush(wanter.userId, {
          title: `${title} is up for auction`,
          body: price,
          url: auctionSearchPath(title),
          tag: `wishlist:${auctionId}`,
        }),
      ),
    );
  }
  return wanters.length;
}

function scheduleWishlistAlerts(auctionId: string): void {
  if (!pushPublicKey()) return;
  const task = notifyWishlisters(auctionId).catch((error: unknown) => {
    console.warn('[auctions] wishlist alerts failed', auctionId, error);
  });
  try {
    // Alerts go out after the response: listing never waits on push delivery.
    after(task);
  } catch {
    // Outside a request scope (scripts, unit tests): the promise simply runs.
  }
}

// ---------------------------------------------------------------------------
// Place bid (escrow)
// ---------------------------------------------------------------------------

export type PlaceBidResult =
  | {
      kind: 'ok';
      auctionId: string;
      amount: number;
      coinsRemaining: number;
      outbidBidderId: string | null;
      /** True when the clock was extended by the anti-sniping rule. */
      extended: boolean;
      /** True when a standing proxy instantly outbid this bid. */
      defended: boolean;
      /** The price that now leads the lot, after any proxy defence. */
      leadingBid: number;
      /** When the lot closes, after any anti-sniping extension. */
      expiresAt: Date;
    }
  | { kind: 'not_found' }
  | { kind: 'not_active' }
  | { kind: 'ended' }
  | { kind: 'own_auction' }
  | { kind: 'too_low'; minimum: number }
  | { kind: 'insufficient'; minimum: number }
  /** A recent account bidding far above the usual price on a player's lot. */
  | { kind: 'over_limit'; limit: number }
  | { kind: 'outpaced' };

/**
 * The leader of a lot can set, change or (at the current price) drop the
 * maximum that defends their lead without raising their bid. No coins move,
 * no bid is added and the clock is left alone.
 */
async function changeLeaderMaximum(
  tx: Prisma.TransactionClient,
  auction: { id: string; startingBid: number; currentBid: number; expiresAt: Date },
  leaderId: string,
  maximum: number,
): Promise<PlaceBidResult> {
  if (!Number.isInteger(maximum) || maximum < auction.currentBid) {
    return { kind: 'too_low', minimum: auction.currentBid };
  }
  const user = await tx.user.findUnique({ where: { id: leaderId }, select: { coins: true } });
  const coins = user?.coins ?? 0;
  if (coins < maximum - auction.currentBid) {
    return { kind: 'insufficient', minimum: minNextBid(auction) };
  }
  const claimed = await tx.auction.updateMany({
    where: {
      id: auction.id,
      status: 'ACTIVE',
      currentBid: auction.currentBid,
      highestBidderId: leaderId,
      expiresAt: { gt: new Date() },
    },
    data:
      maximum > auction.currentBid
        ? { proxyBidderId: leaderId, proxyCeiling: maximum }
        : { proxyBidderId: null, proxyCeiling: null },
  });
  if (claimed.count === 0) throw new AuctionRace();
  return {
    kind: 'ok',
    auctionId: auction.id,
    amount: auction.currentBid,
    coinsRemaining: coins,
    outbidBidderId: null,
    extended: false,
    defended: false,
    leadingBid: auction.currentBid,
    expiresAt: auction.expiresAt,
  };
}

const LOT_PRICE_SELECT = {
  id: true,
  status: true,
  sellerId: true,
  startingBid: true,
  currentBid: true,
  highestBidderId: true,
  proxyBidderId: true,
  proxyCeiling: true,
  expiresAt: true,
} satisfies Prisma.AuctionSelect;

type LotPrice = Prisma.AuctionGetPayload<{ select: typeof LOT_PRICE_SELECT }>;

/** Why this bid cannot be taken whatever happens next, or null. A lot's price never goes down. */
function refusedBid(
  auction: LotPrice | null,
  bidderId: string,
  amount: number,
  maxBid: number | undefined,
): PlaceBidResult | null {
  if (!auction) return { kind: 'not_found' };
  if (auction.status !== 'ACTIVE') return { kind: 'not_active' };
  if (isAuctionExpired(auction.expiresAt)) return { kind: 'ended' };
  if (auction.sellerId === bidderId) return { kind: 'own_auction' };
  // At the current price the leader only changes their maximum.
  if (auction.highestBidderId === bidderId && maxBid !== undefined) return null;
  const minimum = minNextBid(auction);
  return amount < minimum ? { kind: 'too_low', minimum } : null;
}

export async function placeBid(
  auctionId: string,
  bidderId: string,
  amount: number,
  maxBid?: number,
  options: { botOnly?: boolean } = {},
): Promise<PlaceBidResult> {
  try {
    for (let look = 0; look < BID_LOOKS; look += 1) {
      // On a crowded lot most bids are already beaten when they arrive. They are answered here,
      // without waiting in line for the lot or holding a database connection others need.
      const seen = await prisma.auction.findUnique({
        where: { id: auctionId },
        select: LOT_PRICE_SELECT,
      });
      const beaten = refusedBid(seen, bidderId, amount, maxBid);
      if (beaten || !seen) return beaten ?? { kind: 'not_found' };
      const result = await retryOnConflict(() =>
        bidOnce(seen.currentBid, auctionId, bidderId, amount, maxBid, options),
      );
      if (result) return result;
    }
    return { kind: 'outpaced' };
  } catch (error) {
    // Every new try lost to another bid on a crowded lot: this bid was not placed, and the player
    // should look at the new price, not read that something broke.
    if (error instanceof AuctionRace || isTransactionConflict(error)) {
      return { kind: 'outpaced' } as const;
    }
    throw error;
  }
}

/**
 * One try at a bid on a lot last seen at `seenBid`; null when another bid landed since.
 *
 * It holds the lot's row, so players bidding at the same moment go one after the other. Read
 * Committed on purpose: PostgreSQL checks the price again after the wait, so everybody the winner
 * beat leaves the line at once, where Serializable would undo their work and start them all over.
 */
async function bidOnce(
  seenBid: number,
  auctionId: string,
  bidderId: string,
  amount: number,
  maxBid: number | undefined,
  options: { botOnly?: boolean },
): Promise<PlaceBidResult | null> {
  return prisma.$transaction(async (tx) => {
    const held = await tx.$queryRaw<unknown[]>`
      SELECT "id" FROM "auctions"
      WHERE "id" = ${auctionId} AND "currentBid" = ${seenBid} FOR UPDATE`;
    if (held.length === 0) return null;
    const auction = await tx.auction.findUnique({
      where: { id: auctionId },
      select: {
        ...LOT_PRICE_SELECT,
        card: { select: { rarity: true } },
        seller: { select: { isHouse: true, isBot: true } },
      },
    });
    const refused = refusedBid(auction, bidderId, amount, maxBid);
    if (refused || !auction) return refused ?? { kind: 'not_found' };
    // An overpriced bid would hand another player what a gift may not. The
    // game's own lots pay nobody, so there a new player bids what they like.
    if (!options.botOnly && !auction.seller.isHouse && !auction.seller.isBot) {
      const limit = await bidLimit(tx, bidderId, auction.card.rarity as RarityTier, new Date());
      if (limit !== null && Math.max(amount, maxBid ?? 0) > limit) {
        return { kind: 'over_limit', limit } as const;
      }
    }
    if (options.botOnly) {
      // A bot's bid (lib/server/bots.ts): only on a lot no player has bid
      // on. Checked here, inside the bid's own transaction, so a player's
      // bid that lands first always stops it.
      const playerBid = await tx.bid.findFirst({
        where: { auctionId, bidder: { isBot: false } },
        select: { id: true },
      });
      if (playerBid) return { kind: 'outpaced' } as const;
    }

    // The leader may raise their own bid like anyone else (owner's rule,
    // 2026-12-23). At the current price they only change their maximum.
    if (
      auction.highestBidderId === bidderId &&
      maxBid !== undefined &&
      amount <= auction.currentBid
    ) {
      return await changeLeaderMaximum(tx, auction, bidderId, maxBid);
    }

    const minimum = minNextBid(auction);
    if (!Number.isInteger(amount) || amount < minimum) {
      return { kind: 'too_low', minimum } as const;
    }
    const ceiling = maxBid ?? amount;
    if (!Number.isInteger(ceiling) || ceiling < amount) {
      return { kind: 'too_low', minimum } as const;
    }

    // Both balances this bid may move, always in the same order: two players who outbid each
    // other on two lots at once would otherwise each hold what the other needs.
    const purses = [
      ...new Set([bidderId, ...(auction.highestBidderId ? [auction.highestBidderId] : [])]),
    ].sort();
    await tx.$queryRaw`
        SELECT "id" FROM "users" WHERE "id" = ANY(${purses}) ORDER BY "id" FOR NO KEY UPDATE`;

    const nowMs = Date.now();
    const sniped = auction.expiresAt.getTime() - nowMs <= SNIPE_WINDOW_MS;
    const closesAt = sniped ? new Date(nowMs + SNIPE_EXTENSION_MS) : auction.expiresAt;
    const clockWrite = sniped ? { expiresAt: closesAt } : {};
    /*
     * Optimistic-concurrency claim: the standing bid (and holder) must be
     * exactly what was read above, and the clock must still run. A rival
     * bid, buyout or settlement landing first makes the claim a no-op
     * instead of stranding escrow or double-refunding the previous holder -
     * the throw rolls every balance change in this transaction back.
     */
    const claimWhere = {
      id: auctionId,
      status: 'ACTIVE' as const,
      currentBid: auction.currentBid,
      highestBidderId: auction.highestBidderId,
      expiresAt: { gt: new Date(nowMs) },
    };
    const clearProxy = { proxyBidderId: null, proxyCeiling: null };

    /*
     * A standing proxy only counts when its owner still holds the lead:
     * only then is part of the ceiling already in escrow. Anything else is
     * stale and is cleared by whichever bid lands next.
     */
    const rivalId =
      auction.proxyBidderId !== null &&
      auction.proxyBidderId !== bidderId &&
      auction.proxyBidderId === auction.highestBidderId &&
      auction.proxyCeiling !== null
        ? auction.proxyBidderId
        : null;
    const rivalMax = rivalId !== null ? (auction.proxyCeiling ?? 0) : 0;

    /*
     * Proxy defense, second-price style: the earlier ceiling wins ties, and
     * the leader answers one minimum raise above the challenger's ceiling,
     * capped at their own. The challenger's ceiling must be covered by
     * their balance, so an unfunded maximum can never push the leader's
     * price up. Nothing leaves the challenger's balance on this path; the
     * leader's escrow tops up by the difference (guarded - a short balance
     * forfeits the proxy and the challenger takes the lead below).
     */
    let rivalForfeited = false;
    if (rivalId !== null && rivalMax >= ceiling) {
      const funds = await tx.user.findUnique({
        where: { id: bidderId },
        select: { coins: true },
      });
      if ((funds?.coins ?? 0) < ceiling) return { kind: 'insufficient', minimum } as const;

      const defensePrice = Math.min(
        rivalMax,
        minNextBid({ startingBid: auction.startingBid, currentBid: ceiling }),
      );
      const topUp = await tx.user.updateMany({
        where: { id: rivalId, coins: { gte: defensePrice - auction.currentBid } },
        data: {
          coins: { decrement: defensePrice - auction.currentBid },
          coinReason: coinReason('auction_bid', auction.id),
        },
      });
      if (topUp.count === 1) {
        const claimed = await tx.auction.updateMany({
          where: claimWhere,
          data: {
            currentBid: defensePrice,
            highestBidderId: rivalId,
            ...clockWrite,
            // The leader keeps whatever ceiling is left above the new price.
            ...(rivalMax > defensePrice ? {} : clearProxy),
          },
        });
        if (claimed.count === 0) throw new AuctionRace();
        await tx.bid.create({ data: { auctionId, bidderId, amount: ceiling } });
        await tx.bid.create({
          data: { auctionId, bidderId: rivalId, amount: defensePrice },
        });
        return {
          kind: 'ok',
          auctionId,
          amount: ceiling,
          coinsRemaining: funds?.coins ?? 0,
          outbidBidderId: null,
          extended: sniped,
          defended: true,
          leadingBid: defensePrice,
          expiresAt: closesAt,
        } as const;
      }
      rivalForfeited = true;
    }

    /*
     * The bidder takes the lead. Against a beaten proxy they pay one
     * minimum raise above its ceiling (never less than the amount they
     * typed, never more than their own ceiling). Duplicate copies are
     * first-class rows, so winning a card already in the collection simply
     * adds another instance. A bidder raising their own standing bid only
     * owes the difference - the rest is already escrowed. Everyone else
     * pays in full up front, and the previous holder is refunded below.
     */
    const pay =
      rivalId !== null && !rivalForfeited
        ? Math.max(
            amount,
            Math.min(
              ceiling,
              minNextBid({ startingBid: auction.startingBid, currentBid: rivalMax }),
            ),
          )
        : amount;
    const movement = escrowMovement({
      auction,
      highestBidderId: auction.highestBidderId,
      bidderId,
      amount: pay,
    });

    const debited = await tx.user.updateMany({
      where: { id: bidderId, coins: { gte: movement.debitBidder } },
      data: {
        coins: { decrement: movement.debitBidder },
        coinReason: coinReason('auction_bid', auction.id),
      },
    });
    if (debited.count === 0) return { kind: 'insufficient', minimum } as const;

    /*
     * Proxy registration: a ceiling above the paid amount auto-defends
     * later bids; a ceiling at/below it leaves plain highest-bid-wins. With
     * no ceiling stated, a proxy the bidder already owns survives unless
     * this bid reaches it, and any other proxy (beaten or stale) is cleared.
     */
    const ownProxy = auction.proxyBidderId === bidderId;
    const proxyWrite =
      maxBid !== undefined
        ? ceiling > pay
          ? { proxyBidderId: bidderId, proxyCeiling: ceiling }
          : clearProxy
        : ownProxy
          ? (auction.proxyCeiling ?? 0) <= pay
            ? clearProxy
            : {}
          : auction.proxyBidderId !== null
            ? clearProxy
            : {};
    const claimed = await tx.auction.updateMany({
      where: claimWhere,
      data: {
        currentBid: pay,
        highestBidderId: bidderId,
        ...clockWrite,
        ...proxyWrite,
      },
    });
    if (claimed.count === 0) throw new AuctionRace();

    if (movement.refundBidderId !== null && movement.refundAmount > 0) {
      await tx.user.update({
        where: { id: movement.refundBidderId },
        data: {
          coins: { increment: movement.refundAmount },
          coinReason: coinReason('auction_refund', auction.id),
        },
      });
    }

    await tx.bid.create({
      data: { auctionId, bidderId, amount: pay },
    });

    const after = await tx.user.findUnique({
      where: { id: bidderId },
      select: { coins: true },
    });

    return {
      kind: 'ok',
      auctionId,
      amount: pay,
      coinsRemaining: after?.coins ?? 0,
      outbidBidderId: movement.refundBidderId,
      extended: sniped,
      defended: false,
      leadingBid: pay,
      expiresAt: closesAt,
    } as const;
  });
}

// ---------------------------------------------------------------------------
// Settle expired auctions
// ---------------------------------------------------------------------------

export interface SettledAuction {
  auctionId: string;
  outcome: 'sold' | 'expired';
  price: number | null;
  /** The part of `price` burned as the marketplace fee; null when nothing sold. */
  fee: number | null;
  winnerId: string | null;
}

/** Tell the seller and the winner about a settled sale. */
async function notifySale(result: SettledAuction): Promise<void> {
  const id = result.auctionId;
  const listing = await prisma.auction.findUnique({
    where: { id },
    select: {
      sellerId: true,
      seller: { select: { isHouse: true, isBot: true } },
      // Only the winner's public username is used, never anything else.
      highestBidder: { select: { isBot: true, username: true } },
      card: { select: { displayTitle: true } },
    },
  });
  if (listing && listing.seller?.isHouse !== true && listing.seller?.isBot !== true) {
    const sale = {
      price: result.price ?? 0,
      fee: result.fee ?? 0,
      buyerName: listing.highestBidder?.username ?? null,
      cardTitle: listing.card.displayTitle,
    };
    const { buyer, card } = soldNoticeParts(sale);
    await sendWebPush(listing.sellerId, {
      title: 'Your card sold',
      body:
        sale.fee > 0
          ? `${buyer} bought ${card} for ${formatWikicoins(sale.price)}. You received ${formatWikicoins(sale.price - sale.fee)}.`
          : `${buyer} bought ${card} for ${formatWikicoins(sale.price)}.`,
      url: '/auctions?tab=sales',
      tag: `sold:${id}`,
    });
    await emailAuctionNotice(listing.sellerId, 'SOLD', id, soldEmail(sale));
  }
  if (result.winnerId && listing && listing.highestBidder?.isBot !== true)
    await sendWebPush(result.winnerId, {
      title: 'Auction won',
      body: `${listing.card.displayTitle} is now in your collection.`,
      url: '/collection',
      tag: `won:${id}`,
    });
}

export async function settleDueAuctions(
  now: Date = new Date(),
  onlyId?: string,
): Promise<{
  settled: SettledAuction[];
  /** Lots left as they were because closing them failed. */
  failed: number;
}> {
  const due = await prisma.auction.findMany({
    where: {
      ...(onlyId ? { id: onlyId } : {}),
      status: 'ACTIVE',
      expiresAt: { lte: now },
    },
    select: { id: true },
    orderBy: { expiresAt: 'asc' },
    take: 100,
  });

  const settled: SettledAuction[] = [];
  let failed = 0;
  for (const { id } of due) {
    // One lot that fails to settle must not hold up the rest: the batch is
    // oldest first, so a throw here would block every later lot, every run.
    let result: SettledAuction | null;
    try {
      result = await settleOneAuction(id, now);
    } catch (error) {
      console.error(`[auctions] could not settle ${id}:`, error);
      failed += 1;
      continue;
    }
    if (result) {
      settled.push(result);
    }
  }
  const sold = settled.filter((result) => result.outcome === 'sold');
  if (sold.length > 0) {
    // One after the other, so a busy close does not hit the email service's rate limit.
    await afterResponse('sale-notice', async () => {
      for (const sale of sold) {
        await notifySale(sale).catch((error: unknown) => {
          console.error(`[sale-notice] ${sale.auctionId} failed:`, error);
        });
      }
    });
  }
  return { settled, failed };
}

/**
 * Closes this player's lots and bids whose time is up. The midnight job or a visit to the Auction
 * House closes the others; without this, a card won overnight, or the coins of a sale, stayed away
 * from a player who opened any other page. Returns how many lots closed.
 */
export async function settleOwnDueAuctions(userId: string): Promise<number> {
  return settleDueWhere({ OR: [{ sellerId: userId }, { highestBidderId: userId }] });
}

/**
 * Closes the ended lots a real player sold or leads, so that their notice does not wait for a visit
 * to the Auction House or for midnight. Lots between bots are left to those.
 */
export async function settlePlayersDueAuctions(): Promise<number> {
  return settleDueWhere({
    OR: [{ seller: { isBot: false } }, { highestBidder: { isBot: false } }],
  });
}

async function settleDueWhere(where: Prisma.AuctionWhereInput): Promise<number> {
  const now = new Date();
  const due = await prisma.auction.findMany({
    where: { status: 'ACTIVE', expiresAt: { lte: now }, ...where },
    select: { id: true },
    orderBy: { expiresAt: 'asc' },
    take: 50,
  });
  let closed = 0;
  for (const { id } of due) closed += (await settleDueAuctions(now, id)).settled.length;
  return closed;
}

/**
 * Settle a single auction. Returns null when another worker got there first
 * (status left ACTIVE), which makes settlement safe to retry and to run from
 * a cron tick as well as from the marketplace page load.
 */
async function settleOneAuction(auctionId: string, now: Date): Promise<SettledAuction | null> {
  try {
    return await settleOneAuctionTx(auctionId, now);
  } catch (error) {
    // Another settler stamped the lot first: the transaction rolled back.
    if (error instanceof AuctionRace) return null;
    throw error;
  }
}

async function settleOneAuctionTx(auctionId: string, now: Date): Promise<SettledAuction | null> {
  return auctionTransaction(async (tx): Promise<SettledAuction | null> => {
    const auction = await tx.auction.findUnique({
      where: { id: auctionId },
      select: {
        id: true,
        status: true,
        sellerId: true,
        currentBid: true,
        highestBidderId: true,
        expiresAt: true,
        userCardId: true,
        startingBid: true,
        cardId: true,
        card: { select: { rarity: true } },
        seller: { select: { isHouse: true, isBot: true } },
      },
    });
    if (!auction?.userCardId) return null;
    const houseLot = auction.seller?.isHouse === true;
    const botLot = auction.seller?.isBot === true;

    const outcome = settleOutcome({
      auction,
      highestBid:
        auction.highestBidderId !== null
          ? { bidderId: auction.highestBidderId, amount: auction.currentBid }
          : null,
      now: now.getTime(),
    });

    if (outcome.kind === 'not_active' || outcome.kind === 'not_due') return null;

    if (
      outcome.kind === 'expired_no_bids' &&
      !houseLot &&
      !botLot &&
      botsEnabledFlag(process.env.BOTS_ENABLED)
    ) {
      // Last call: a player's lot nobody bid on may be bought by a player run
      // by the game, at its reserve or the fair price, whichever is higher.
      // Bots never bid while the lot is open (see lib/bots.ts), so no player
      // ever pays more because of them.
      const buy = await botLastCallBuy(
        tx,
        {
          auctionId,
          sellerId: auction.sellerId,
          startingBid: auction.startingBid,
          rarity: auction.card.rarity as RarityTier,
          cardId: auction.cardId,
        },
        now,
      );
      if (buy) {
        const { fee, sellerReceives } = splitSale(buy.price);
        const stamped = await tx.auction.updateMany({
          where: {
            id: auctionId,
            status: 'ACTIVE',
            currentBid: auction.currentBid,
            highestBidderId: auction.highestBidderId,
            expiresAt: { equals: auction.expiresAt, lte: now },
          },
          data: {
            status: 'COMPLETED',
            highestBidderId: buy.botId,
            currentBid: buy.price,
            saleFee: fee,
          },
        });
        if (stamped.count === 0) throw new AuctionRace();
        await tx.userCard.update({
          where: { id: auction.userCardId },
          data: { userId: buy.botId, inAuction: false, tags: [] },
        });
        // The seller is paid as for any sale. No guild points and no market price
        // history: bots stay out of rankings and market statistics.
        await tx.user.update({
          where: { id: auction.sellerId },
          data: {
            coins: { increment: sellerReceives },
            coinReason: coinReason('auction_sale', auction.id),
          },
        });
        await tx.trade.updateMany({
          where: {
            status: TRADE_PENDING,
            offeredCards: { some: { userCardId: auction.userCardId } },
          },
          data: { status: 'CANCELLED', receiverNote: CARD_MOVED_NOTE, resolvedAt: now },
        });
        return { auctionId, outcome: 'sold', price: buy.price, fee, winnerId: buy.botId };
      }
    }

    if (outcome.kind === 'expired_no_bids') {
      // Conditional stamp first: a concurrent settler wins instead of us
      // expiring the copy twice.
      const stamped = await tx.auction.updateMany({
        where: {
          id: auctionId,
          status: 'ACTIVE',
          currentBid: auction.currentBid,
          highestBidderId: auction.highestBidderId,
          expiresAt: { equals: auction.expiresAt, lte: now },
        },
        data: { status: 'EXPIRED' },
      });
      if (stamped.count === 0) return null;
      if (houseLot) {
        // An unsold house lot was minted for the listing: remove it (with
        // its bid-less listing) so a game-run seller never builds a collection.
        await tx.auction.delete({ where: { id: auctionId } });
        await tx.userCard.delete({ where: { id: auction.userCardId } });
      } else {
        await tx.userCard.update({
          where: { id: auction.userCardId },
          data: { inAuction: false },
        });
      }
      return { auctionId, outcome: 'expired', price: null, fee: null, winnerId: null };
    }

    // Ownership moves to the winner; the winner's escrow already left their
    // balance when they bid, so only the seller is credited here. The copy
    // leaves escrow under its new owner - duplicates are plain rows, so no
    // collision check is needed even when the winner owns the card already.
    // The stamp below is conditional for the same reason as above: only the
    // worker that owns it pays out, so a double tick can never credit twice.
    // A house lot credits nobody, so there is no seller to take a fee from.
    const { fee, sellerReceives } = houseLot
      ? { fee: 0, sellerReceives: 0 }
      : splitSale(outcome.price);
    const stamped = await tx.auction.updateMany({
      where: {
        id: auctionId,
        status: 'ACTIVE',
        currentBid: auction.currentBid,
        highestBidderId: auction.highestBidderId,
        expiresAt: { equals: auction.expiresAt, lte: now },
      },
      data: { status: 'COMPLETED', saleFee: fee },
    });
    if (stamped.count === 0) return null;
    // Tags are the seller's own labels: they never travel with the copy.
    await tx.userCard.update({
      where: { id: auction.userCardId },
      data: { userId: outcome.winnerId, inAuction: false, tags: [] },
    });
    if (botLot) {
      // A bot's lot: the bot is paid but scores nothing (no guild points, no
      // rankings). A player's purchase counts in the market price history;
      // a sale between two bots does not, since the game set both prices.
      await tx.user.update({
        where: { id: auction.sellerId },
        data: {
          coins: { increment: sellerReceives },
          coinReason: coinReason('auction_sale', auction.id),
        },
      });
      const winner = await tx.user.findUnique({
        where: { id: outcome.winnerId },
        select: { isBot: true },
      });
      if (winner !== null && !winner.isBot) {
        await tx.marketSale.create({
          data: { cardId: auction.cardId, price: outcome.price, soldAt: now },
        });
      }
    } else if (!houseLot) {
      // House lots: the winner's coins leave the game, score nothing, and
      // stay out of the market price history (only sales by players and bots).
      await tx.user.update({
        where: { id: auction.sellerId },
        data: {
          coins: { increment: sellerReceives },
          coinReason: coinReason('auction_sale', auction.id),
        },
      });
      // The week the lot ended in, however late it is settled.
      const at = auction.expiresAt < now ? auction.expiresAt : now;
      const { points, inPriceHistory } = await saleCounts(tx, {
        auctionId: auction.id,
        sellerId: auction.sellerId,
        winnerId: outcome.winnerId,
        rarity: auction.card.rarity as RarityTier,
        price: outcome.price,
        at,
      });
      await recordGuildActivity(
        tx,
        auction.sellerId,
        `auction:${auction.id}`,
        'AUCTION',
        points,
        at,
      );
      if (inPriceHistory) {
        await tx.marketSale.create({
          data: { cardId: auction.cardId, price: outcome.price, soldAt: now },
        });
      }
    }

    // Rival pending trades pinning the copy can never complete now that it
    // moved - cancel them eagerly, the same as the buyout path does, rather
    // than letting them dangle PENDING forever.
    await tx.trade.updateMany({
      where: {
        status: TRADE_PENDING,
        offeredCards: { some: { userCardId: auction.userCardId } },
      },
      data: { status: 'CANCELLED', receiverNote: CARD_MOVED_NOTE, resolvedAt: now },
    });

    return { auctionId, outcome: 'sold', price: outcome.price, fee, winnerId: outcome.winnerId };
  });
}

// ---------------------------------------------------------------------------
// Cancel listing
// ---------------------------------------------------------------------------

export type CancelListingResult =
  | { kind: 'ok'; auctionId: string }
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  | { kind: 'not_active' }
  | { kind: 'has_bids' };

export async function cancelListing(
  auctionId: string,
  sellerId: string,
): Promise<CancelListingResult> {
  return auctionTransaction(async (tx) => {
    const auction = await tx.auction.findUnique({
      where: { id: auctionId },
      select: { id: true, sellerId: true, status: true, currentBid: true, userCardId: true },
    });
    if (!auction?.userCardId) return { kind: 'not_found' } as const;
    if (auction.sellerId !== sellerId) return { kind: 'forbidden' } as const;
    if (auction.status !== 'ACTIVE') return { kind: 'not_active' } as const;
    // Cancelling a bid-on auction would strand escrow; the seller's way out is
    // to let the clock run and collect the sale. The stamp is conditional so
    // a bid landing mid-cancel wins instead of stranding its escrow.
    if (auction.currentBid > 0) return { kind: 'has_bids' } as const;

    const cancelled = await tx.auction.updateMany({
      where: { id: auctionId, status: 'ACTIVE', currentBid: 0 },
      data: { status: 'CANCELLED' },
    });
    if (cancelled.count === 0) return { kind: 'not_active' } as const;
    await tx.userCard.update({
      where: { id: auction.userCardId },
      data: { inAuction: false },
    });
    return { kind: 'ok', auctionId } as const;
  });
}

// ---------------------------------------------------------------------------
// Instant buyout
// ---------------------------------------------------------------------------

export type BuyoutResult =
  | {
      kind: 'ok';
      auctionId: string;
      price: number;
      fee: number;
      sellerReceives: number;
      coinsRemaining: number;
      invalidatedTrades: number;
      /** Whoever held the lead and was refunded, to tell them. */
      refundedBidderId: string | null;
    }
  | { kind: 'not_found' }
  | { kind: 'not_active' }
  | { kind: 'ended' }
  | { kind: 'own_auction' }
  | { kind: 'no_buyout' }
  | { kind: 'bid_above_buyout' }
  | { kind: 'insufficient' }
  | { kind: 'contested' };

export async function buyoutAuction(auctionId: string, buyerId: string): Promise<BuyoutResult> {
  try {
    return await auctionTransaction(async (tx) => {
      const auction = await tx.auction.findUnique({
        where: { id: auctionId },
        select: {
          id: true,
          status: true,
          sellerId: true,
          startingBid: true,
          currentBid: true,
          buyoutPrice: true,
          highestBidderId: true,
          expiresAt: true,
          userCardId: true,
          cardId: true,
          card: { select: { rarity: true } },
          seller: { select: { isHouse: true, isBot: true } },
        },
      });
      if (!auction?.userCardId) return { kind: 'not_found' } as const;
      if (auction.status !== 'ACTIVE') return { kind: 'not_active' } as const;
      if (isAuctionExpired(auction.expiresAt)) return { kind: 'ended' } as const;
      if (auction.sellerId === buyerId) return { kind: 'own_auction' } as const;

      const price = auction.buyoutPrice;
      if (price === null || !Number.isInteger(price) || price <= 0) {
        return { kind: 'no_buyout' } as const;
      }
      // Once bidding reaches the buyout price, instant-buy would undercut the
      // leader (and the seller): the listing is decided by bids from then on.
      if (auction.currentBid >= price) return { kind: 'bid_above_buyout' } as const;

      // Charge the full buyout price atomically; losers of the check hear 402.
      const debited = await tx.user.updateMany({
        where: { id: buyerId, coins: { gte: price } },
        data: { coins: { decrement: price }, coinReason: coinReason('auction_buyout', auction.id) },
      });
      if (debited.count === 0) return { kind: 'insufficient' } as const;

      /*
       * Conditional stamp before anything moves: a rival bid, buyout or
       * settlement landing first (or the clock running out) contests this
       * buyout instead of double-spending it. The throw rolls the debit
       * back with it.
       */
      const { fee, sellerReceives } = splitSale(price);
      const stamped = await tx.auction.updateMany({
        where: {
          id: auctionId,
          status: 'ACTIVE',
          currentBid: auction.currentBid,
          highestBidderId: auction.highestBidderId,
          buyoutPrice: price,
          expiresAt: { equals: auction.expiresAt, gt: new Date() },
        },
        data: { status: 'COMPLETED', highestBidderId: buyerId, currentBid: price, saleFee: fee },
      });
      if (stamped.count === 0) throw new AuctionRace();

      // Refund whoever held escrow - the buyout jumps the queue ahead of them.
      if (auction.highestBidderId !== null && auction.currentBid > 0) {
        await tx.user.update({
          where: { id: auction.highestBidderId },
          data: {
            coins: { increment: auction.currentBid },
            coinReason: coinReason('auction_refund', auction.id),
          },
        });
      }

      // The copy changes hands under its new owner, out of escrow.
      await tx.userCard.update({
        where: { id: auction.userCardId },
        data: { userId: buyerId, inAuction: false, tags: [] },
      });
      if (auction.seller?.isBot === true) {
        // A bot's lot: paid like any seller and counted in market prices
        // (only players buy out, so this is never a sale between two bots),
        // but kept out of rankings (no guild points).
        await tx.user.update({
          where: { id: auction.sellerId },
          data: {
            coins: { increment: sellerReceives },
            coinReason: coinReason('auction_sale', auction.id),
          },
        });
        await tx.marketSale.create({
          data: { cardId: auction.cardId, price, soldAt: new Date() },
        });
      } else if (auction.seller?.isHouse !== true) {
        await tx.user.update({
          where: { id: auction.sellerId },
          data: {
            coins: { increment: sellerReceives },
            coinReason: coinReason('auction_sale', auction.id),
          },
        });
        const at = new Date();
        const { points, inPriceHistory } = await saleCounts(tx, {
          auctionId: auction.id,
          sellerId: auction.sellerId,
          winnerId: buyerId,
          rarity: auction.card.rarity as RarityTier,
          price: sellerReceives,
          at,
        });
        await recordGuildActivity(
          tx,
          auction.sellerId,
          `auction:${auction.id}`,
          'AUCTION',
          points,
          at,
        );
        if (inPriceHistory) {
          await tx.marketSale.create({ data: { cardId: auction.cardId, price, soldAt: at } });
        }
      }

      // Rival pending trades pinning the copy can never complete now that it
      // moved - cancel them eagerly rather than letting them dangle.
      const invalidated = await tx.trade.updateMany({
        where: {
          status: TRADE_PENDING,
          offeredCards: { some: { userCardId: auction.userCardId } },
        },
        data: { status: 'CANCELLED', receiverNote: CARD_MOVED_NOTE, resolvedAt: new Date() },
      });

      const after = await tx.user.findUnique({
        where: { id: buyerId },
        select: { coins: true },
      });

      return {
        kind: 'ok',
        auctionId,
        price,
        fee,
        sellerReceives,
        coinsRemaining: after?.coins ?? 0,
        invalidatedTrades: invalidated.count,
        /** Whoever held the lead and was refunded, to tell them. */
        refundedBidderId:
          auction.highestBidderId !== null && auction.currentBid > 0
            ? auction.highestBidderId
            : null,
      } as const;
    });
  } catch (error) {
    if (error instanceof AuctionRace) return { kind: 'contested' } as const;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Bidder dashboard
// ---------------------------------------------------------------------------

export interface MyBidView {
  auctionId: string;
  status: string;
  startingBid: number;
  buyoutPrice: number | null;
  currentBid: number;
  highestBidderId: string | null;
  expiresAt: string;
  bidsCount: number;
  /** My latest bid, or the final buyout price when I won without a bid. */
  myBid: number | null;
  /** The caller's automatic bid limit, when one stands. */
  myMaxBid: number | null;
  /** True when I'm leading an active auction or won its completed sale. */
  winning: boolean;
  seller: { id: string; username: string };
  card: {
    id: string;
    wikiTitle: string;
    displayTitle: string;
    snippet: string;
    /** Article lead; absent on rows minted before the column existed. */
    extract?: string;
    imageUrl: string | null;
    pageUrl: string | null;
    rarity: string;
    rarityLabel: string;
    atk: number;
    def: number;
    power: number;
    pageviews: number;
    categories: string[];
    isSensitive: boolean;
    variant: CardVariant;
  };
}

function toMyBidView(
  row: {
    id: string;
    status: string;
    startingBid: number;
    buyoutPrice: number | null;
    currentBid: number;
    highestBidderId: string | null;
    proxyBidderId?: string | null;
    proxyCeiling?: number | null;
    expiresAt: Date;
    updatedAt: Date;
    seller: { id: string; username: string };
    bids: Array<{ amount: number }>;
    userCard: { isShiny: boolean } | null;
    card: {
      id: string;
      wikiTitle: string;
      displayTitle: string;
      snippet: string;
      extract?: string;
      imageUrl: string | null;
      customImageUrl: string | null;
      pageUrl: string | null;
      rarity: RarityTier;
      atk: number;
      def: number;
      pageviews: number;
      categories: string[];
      isSensitive: boolean;
    };
  },
  userId: string,
  bidsCount: number,
): MyBidView {
  const card = row.card;
  const art = resolveCardImage({
    wikiTitle: card.wikiTitle,
    customImageUrl: card.customImageUrl,
    imageUrl: card.imageUrl,
  });
  return {
    auctionId: row.id,
    status: row.status,
    startingBid: row.startingBid,
    buyoutPrice: row.buyoutPrice,
    currentBid: row.currentBid,
    highestBidderId: row.highestBidderId,
    expiresAt: row.expiresAt.toISOString(),
    bidsCount,
    myMaxBid: row.proxyBidderId === userId ? (row.proxyCeiling ?? null) : null,
    myBid:
      row.status === 'COMPLETED' && row.highestBidderId === userId
        ? row.currentBid
        : (row.bids[0]?.amount ?? null),
    winning: row.highestBidderId === userId,
    seller: row.seller,
    card: {
      id: card.id,
      wikiTitle: card.wikiTitle,
      displayTitle: card.displayTitle,
      snippet: card.snippet,
      extract: card.extract,
      imageUrl: art.url,
      pageUrl: card.pageUrl,
      rarity: card.rarity,
      rarityLabel: RARITY_LABELS[card.rarity],
      atk: card.atk,
      def: card.def,
      power: computePower(card.atk, card.def, card.rarity),
      pageviews: card.pageviews,
      categories: card.categories,
      isSensitive: card.isSensitive,
      variant: { isFullArt: false, isShiny: row.userCard?.isShiny ?? false },
    },
  };
}

/**
 * The bidder's dashboard: live auctions I'm involved in (my latest bid on
 * each, whether I'm winning) plus settled ones I touched.
 *
 * "Involved" means I placed at least one bid - escrowed or refunded. Rows
 * come from my `Bid` history rather than the auction table so refunded,
 * outbid attempts still show in history.
 */
const MY_BID_HISTORY_PAGE_SIZE = 24;

export async function listMyBids(
  userId: string,
  cursors: { active?: string | null; history?: string | null } = {},
): Promise<{
  active: MyBidView[];
  history: MyBidView[];
  activeCount: number;
  historyCount: number;
  wonCount: number;
  activeCursor: string | null;
  historyCursor: string | null;
}> {
  const activeCursorWhere = decodeMyBidCursor(cursors.active, 'expiresAt');
  const historyCursorWhere = decodeMyBidCursor(cursors.history, 'updatedAt');
  // Read the player's own bids first: asked as "lots with a bid of mine", the
  // database goes through every lot ever sold.
  const bidOn = await prisma.bid.groupBy({ by: ['auctionId'], where: { bidderId: userId } });
  const involvedWhere = {
    OR: [{ id: { in: bidOn.map((bid) => bid.auctionId) } }, { highestBidderId: userId }],
  } satisfies Prisma.AuctionWhereInput;
  const activeWhere = {
    AND: [involvedWhere, { status: 'ACTIVE' }],
  } satisfies Prisma.AuctionWhereInput;
  const historyWhere = {
    AND: [involvedWhere, { status: { not: 'ACTIVE' } }],
  } satisfies Prisma.AuctionWhereInput;
  const activePageWhere = activeCursorWhere
    ? ({ AND: [activeWhere, activeCursorWhere] } satisfies Prisma.AuctionWhereInput)
    : activeWhere;
  const historyPageWhere = historyCursorWhere
    ? ({ AND: [historyWhere, historyCursorWhere] } satisfies Prisma.AuctionWhereInput)
    : historyWhere;

  const [activeRows, historyRows, activeCount, historyCount, wonCount] = await Promise.all([
    prisma.auction.findMany({
      where: activePageWhere,
      orderBy: [{ expiresAt: 'asc' }, { id: 'desc' }],
      take: MY_BID_HISTORY_PAGE_SIZE + 1,
      select: myBidSelect(userId),
    }),
    prisma.auction.findMany({
      where: historyPageWhere,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: MY_BID_HISTORY_PAGE_SIZE + 1,
      select: myBidSelect(userId),
    }),
    prisma.auction.count({ where: activeWhere }),
    prisma.auction.count({ where: historyWhere }),
    prisma.auction.count({
      where: {
        AND: [
          involvedWhere,
          { status: { in: ['SOLD', 'COMPLETED'] } },
          { highestBidderId: userId },
        ],
      },
    }),
  ]);

  const hasMoreActive = activeRows.length > MY_BID_HISTORY_PAGE_SIZE;
  const activePageRows = hasMoreActive ? activeRows.slice(0, MY_BID_HISTORY_PAGE_SIZE) : activeRows;
  const hasMoreHistory = historyRows.length > MY_BID_HISTORY_PAGE_SIZE;
  const pageRows = hasMoreHistory ? historyRows.slice(0, MY_BID_HISTORY_PAGE_SIZE) : historyRows;
  const counts = await bidCounts([...activePageRows, ...pageRows].map((row) => row.id));
  const toView = (row: (typeof pageRows)[number]) =>
    toMyBidView(row, userId, counts.get(row.id) ?? 0);
  const active = activePageRows.map(toView);
  const history = pageRows.map(toView);
  const lastActive = activePageRows.at(-1);
  const last = pageRows.at(-1);
  return {
    active,
    history,
    activeCount,
    historyCount,
    wonCount,
    activeCursor:
      hasMoreActive && lastActive ? encodeMyBidCursor(lastActive.expiresAt, lastActive.id) : null,
    historyCursor: hasMoreHistory && last ? encodeMyBidCursor(last.updatedAt, last.id) : null,
  };
}

function myBidSelect(userId: string) {
  return {
    id: true,
    status: true,
    startingBid: true,
    buyoutPrice: true,
    currentBid: true,
    highestBidderId: true,
    proxyBidderId: true,
    proxyCeiling: true,
    expiresAt: true,
    updatedAt: true,
    seller: { select: { id: true, username: true } },
    userCard: { select: { isShiny: true } },
    bids: {
      where: { bidderId: userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1,
      select: { amount: true },
    },
    card: {
      select: {
        id: true,
        wikiTitle: true,
        displayTitle: true,
        snippet: true,
        imageUrl: true,
        customImageUrl: true,
        pageUrl: true,
        rarity: true,
        atk: true,
        def: true,
        pageviews: true,
        categories: true,
        isSensitive: true,
      },
    },
  } as const satisfies Prisma.AuctionSelect;
}

function encodeMyBidCursor(date: Date, id: string): string {
  return Buffer.from(JSON.stringify({ date: date.toISOString(), id })).toString('base64url');
}

function decodeMyBidCursor(
  cursor: string | null | undefined,
  orderField: 'expiresAt' | 'updatedAt',
): Prisma.AuctionWhereInput | null {
  if (!cursor) return null;
  if (cursor.length > 256) throw new RangeError('Invalid history cursor.');
  try {
    const decoded: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      !decoded ||
      typeof decoded !== 'object' ||
      !('date' in decoded) ||
      !('id' in decoded) ||
      typeof decoded.date !== 'string' ||
      typeof decoded.id !== 'string' ||
      decoded.id.length < 1 ||
      decoded.id.length > 64
    ) {
      throw new Error('Invalid history cursor.');
    }
    const date = new Date(decoded.date);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== decoded.date) {
      throw new Error('Invalid history cursor.');
    }
    const operator = orderField === 'updatedAt' ? 'lt' : 'gt';
    return {
      OR: [{ [orderField]: { [operator]: date } }, { [orderField]: date, id: { lt: decoded.id } }],
    };
  } catch {
    throw new RangeError('Invalid history cursor.');
  }
}

export { TIER_LIMITS };
