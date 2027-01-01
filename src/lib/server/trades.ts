/**
 * lib/server/trades.ts
 * ---------------------------------------------------------------------------
 * Database transactions behind the direct-trade routes.
 *
 * The acceptance swap is the critical section: ownership re-verification,
 * the `UserCard.userId` rewrites, the ACCEPTED stamp, rival-trade
 * invalidation and auction cancellation all commit in one transaction. A
 * copy can only change hands once, so anything else touching the swapped
 * copies dies in the same commit rather than dangling.
 */

import { coinReason } from '@/lib/coin-ledger';
import type { CardVariant } from '@/lib/cards/variants';
import 'server-only';

import { resolveCardImage } from '@/lib/artwork-overrides';
import { tagCasings } from '@/lib/server/tag-casings';
import { collectionFacets, NO_FACETS } from '@/lib/server/collection-facets';
import { prisma } from '@/lib/prisma';
import { isSuspended } from '@/lib/moderation';
import { inFoundOrder, searchWithin } from './scoped-search';
import { retryOnConflict } from './transaction-errors';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';
import { giftLimitReached } from './fair-play';
import type { GiftRefusal } from '@/lib/fair-play';
import type { Prisma } from '@/generated/prisma/client';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import {
  planSwapMoves,
  TRADE_ACCEPTED,
  TRADE_CANCELLED,
  TRADE_PENDING,
  TRADE_REJECTED,
  validateAccept,
  CARD_MOVED_NOTE,
  COUNTER_NOTE,
  TRADE_PENDING_PER_PLAYER,
  TRADE_PENDING_TOTAL,
  type TradeProposalInput,
  type TradeSide,
} from '@/lib/trades';
import { pileWindow } from '@/lib/collection-groups';

// ---------------------------------------------------------------------------
// Propose
// ---------------------------------------------------------------------------

export type CreateTradeResult =
  | { kind: 'ok'; trade: { id: string } }
  | { kind: 'receiver_not_found' }
  | { kind: 'not_friends'; username: string }
  /** Suspended: nobody would answer. */
  | { kind: 'unavailable'; username: string }
  | { kind: 'self_trade' }
  | { kind: 'not_owned'; userCardId: string; side: TradeSide }
  | { kind: 'locked'; userCardId: string }
  | { kind: 'favorite'; userCardId: string; side: TradeSide }
  | { kind: 'insufficient_funds'; side: TradeSide }
  | { kind: 'too_many_pending'; scope: 'player' | 'total'; username: string }
  | { kind: 'already_offered'; username: string }
  /** It gives away more than one of the two has left for today. */
  | { kind: 'gift_limit'; refusal: GiftRefusal; username: string };

/** Thrown inside a trade transaction when a guarded debit finds no funds. */
class FundsShortfall extends Error {
  side: TradeSide;
  constructor(side: TradeSide) {
    super('TRADE_FUNDS_SHORTFALL');
    this.side = side;
  }
}

/**
 * Thrown when the terminal stamp finds the trade already settled: a rival
 * answer won the race. Rolling back undoes this attempt's moves, so the
 * caller reports `not_pending` instead of double-applying.
 */
class TradeRace extends Error {
  constructor() {
    super('TRADE_RACE_LOST');
  }
}

class TradeCopyChanged extends Error {
  constructor(readonly userCardId: string) {
    super('TRADE_COPY_CHANGED');
  }
}

/**
 * Thrown inside `counterTrade` when the replacement proposal fails for any
 * reason that `createTradeInTx` reports as a plain return value rather than
 * a thrown error. A transaction only rolls back on a thrown error, so
 * without this the original trade's REJECTED stamp (written just before)
 * would commit even though no counter-offer was actually created.
 */
class CounterCreateFailed extends Error {
  constructor(readonly result: Exclude<CreateTradeResult, { kind: 'ok' }>) {
    super('COUNTER_CREATE_FAILED');
  }
}

/** Retry complete database-only operations after concurrent economy writes. */
async function tradeTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return retryOnConflict(() => prisma.$transaction(run, { isolationLevel: 'Serializable' }));
}

// Interactive-transaction client: same model delegates as `prisma`, minus
// the transaction entry points. Lets the counter flow reuse the proposal
// core inside one transaction instead of duplicating its guards.
type TradeTx = Pick<
  typeof prisma,
  '$queryRaw' | 'user' | 'userCard' | 'auction' | 'trade' | 'friendship'
>;

async function areFriends(tx: Pick<TradeTx, 'friendship'>, a: string, b: string) {
  const friendship = await tx.friendship.findFirst({
    where: {
      status: 'ACCEPTED',
      OR: [
        { requesterId: a, addresseeId: b },
        { requesterId: b, addresseeId: a },
      ],
    },
    select: { id: true },
  });
  return friendship !== null;
}

async function createTradeInTx(
  tx: TradeTx,
  senderId: string,
  input: TradeProposalInput,
  options: { isReply?: boolean } = {},
): Promise<CreateTradeResult> {
  if (input.receiverId === senderId) return { kind: 'self_trade' } as const;

  const receiver = await tx.user.findUnique({
    where: { id: input.receiverId },
    select: {
      id: true,
      username: true,
      isHouse: true,
      isBot: true,
      suspendedAt: true,
      suspendedUntil: true,
    },
  });
  // Game-run accounts do not trade: only players can be trade partners.
  if (!receiver || receiver.isHouse === true) return { kind: 'receiver_not_found' } as const;
  if (isSuspended(receiver)) return { kind: 'unavailable', username: receiver.username } as const;
  // Trades only go between friends (owner's rule, 2026-12-19). A counter
  // is a new offer too, so it needs the friendship to still stand.
  if (!(await areFriends(tx, senderId, input.receiverId)))
    return { kind: 'not_friends', username: receiver.username } as const;
  // A player run by the game answers at once (`botRespondToTrade`).

  // Anti-spam: cap the offers left waiting, per partner and overall. A
  // counter answers an offer, so it always goes through.
  if (!options.isReply) {
    const [toPlayer, total] = await Promise.all([
      tx.trade.count({
        where: { senderId, receiverId: input.receiverId, status: TRADE_PENDING },
      }),
      tx.trade.count({ where: { senderId, status: TRADE_PENDING } }),
    ]);
    if (toPlayer >= TRADE_PENDING_PER_PLAYER) {
      return { kind: 'too_many_pending', scope: 'player', username: receiver.username } as const;
    }
    if (total >= TRADE_PENDING_TOTAL) {
      return { kind: 'too_many_pending', scope: 'total', username: receiver.username } as const;
    }
    // Sent twice after a lost answer, the same coins could be paid twice.
    if (toPlayer > 0) {
      const waiting = await tx.trade.findMany({
        where: {
          senderId,
          receiverId: input.receiverId,
          status: TRADE_PENDING,
          senderCoins: input.senderCoins,
          receiverCoins: input.receiverCoins,
        },
        select: { offeredCards: { select: { userCardId: true } } },
      });
      const asked = [...input.senderCardIds, ...input.receiverCardIds].sort().join();
      const same = waiting.some(
        (trade) =>
          trade.offeredCards
            .map((slot) => slot.userCardId)
            .sort()
            .join() === asked,
      );
      if (same) return { kind: 'already_offered', username: receiver.username } as const;
    }
  }

  // Coin stakes are quoted now, re-checked at acceptance: a proposal with
  // uncovered sender coins never stores.
  if (input.senderCoins > 0) {
    const sender = await tx.user.findUnique({ where: { id: senderId }, select: { coins: true } });
    if (!sender || sender.coins < input.senderCoins) {
      return { kind: 'insufficient_funds', side: 'SENDER' } as const;
    }
  }

  const copies = await tx.userCard.findMany({
    where: { id: { in: [...input.senderCardIds, ...input.receiverCardIds] } },
    select: {
      id: true,
      userId: true,
      cardId: true,
      inAuction: true,
      isFavorite: true,
      card: { select: { id: true, rarity: true } },
    },
  });
  const byId = new Map(copies.map((copy) => [copy.id, copy]));

  // Each pinned copy must still be owned by the side offering it.
  const ownership: Array<{ id: string; owner: string }> = [
    ...input.senderCardIds.map((id) => ({ id, owner: senderId })),
    ...input.receiverCardIds.map((id) => ({ id, owner: input.receiverId })),
  ];
  for (const { id, owner } of ownership) {
    const copy = byId.get(id);
    if (!copy || copy.userId !== owner) {
      const side: TradeSide = input.senderCardIds.includes(id) ? 'SENDER' : 'RECEIVER';
      return { kind: 'not_owned', userCardId: id, side } as const;
    }
  }

  // Acceptance only moves copies that are not favourited, so a proposal
  // holding a favourite could never be accepted. Refuse it up front.
  for (const { id } of ownership) {
    if (byId.get(id)?.isFavorite) {
      const side: TradeSide = input.senderCardIds.includes(id) ? 'SENDER' : 'RECEIVER';
      return { kind: 'favorite', userCardId: id, side } as const;
    }
  }

  // Copies change owners by rewriting `UserCard.userId` per instance, so
  // receiving a card already in the collection simply adds another copy.

  // Copies on the auction block cannot be offered - checked two ways:
  // the ACTIVE-auction query below, plus the explicit escrow flag (which
  // also covers inconsistent states where the flag outlives its auction).
  const flagged = [...byId.values()].find((copy) => copy.inAuction);
  if (flagged) {
    return { kind: 'locked', userCardId: flagged.id } as const;
  }
  const locked = await tx.auction.findMany({
    where: { userCardId: { in: ownership.map((entry) => entry.id) }, status: 'ACTIVE' },
    select: { userCardId: true },
  });
  if (locked.length > 0) {
    return { kind: 'locked', userCardId: locked[0]?.userCardId ?? '' } as const;
  }

  // Said now rather than when the other player accepts, which checks it again.
  const slots = (ids: readonly string[], side: TradeSide) =>
    ids.map((id) => ({ side, userCard: { card: byId.get(id)!.card } }));
  const refusal = await giftLimitReached(
    tx,
    {
      senderId,
      receiverId: input.receiverId,
      senderCoins: input.senderCoins,
      receiverCoins: input.receiverCoins,
      offeredCards: [
        ...slots(input.senderCardIds, 'SENDER'),
        ...slots(input.receiverCardIds, 'RECEIVER'),
      ],
    },
    new Date(),
  );
  if (refusal) return { kind: 'gift_limit', refusal, username: receiver.username } as const;

  const trade = await tx.trade.create({
    data: {
      senderId,
      receiverId: input.receiverId,
      status: TRADE_PENDING,
      senderNote: input.senderNote,
      senderCoins: input.senderCoins,
      receiverCoins: input.receiverCoins,
      offeredCards: {
        create: [
          ...input.senderCardIds.map((userCardId) => ({ userCardId, side: 'SENDER' })),
          ...input.receiverCardIds.map((userCardId) => ({ userCardId, side: 'RECEIVER' })),
        ],
      },
    },
    select: { id: true },
  });
  return { kind: 'ok', trade } as const;
}

export async function createTrade(
  senderId: string,
  input: TradeProposalInput,
): Promise<CreateTradeResult> {
  try {
    return await tradeTransaction((tx) => createTradeInTx(tx, senderId, input));
  } catch (error) {
    if (error instanceof FundsShortfall)
      return { kind: 'insufficient_funds', side: error.side } as const;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export interface TradeCardView {
  userCardId: string;
  side: TradeSide;
  card: {
    id: string;
    wikiTitle: string;
    displayTitle: string;
    snippet: string;
    /** Article lead; absent on rows minted before the column existed. */
    extract?: string;
    imageUrl: string | null;
    rarity: string;
    rarityLabel: string;
    raritySlug: string;
    atk: number;
    def: number;
    power: number;
    pageviews: number;
    isSensitive: boolean;
    variant: CardVariant;
  };
  /**
   * Only on cards the viewer would receive in a pending offer: how many
   * copies they already own and whether the card is on their wishlist.
   */
  forYou?: { owned: number; onWishlist: boolean };
}

export interface TradeView {
  id: string;
  status: string;
  sender: { id: string; username: string };
  receiver: { id: string; username: string };
  senderNote: string | null;
  receiverNote: string | null;
  /** Wikicoins the sender adds on top of their cards. */
  senderCoins: number;
  /** Wikicoins the receiver adds on top of their cards. */
  receiverCoins: number;
  createdAt: string;
  resolvedAt: string | null;
  offeredCards: TradeCardView[];
}

function toTradeView(row: TradeRow): TradeView {
  return {
    id: row.id,
    status: row.status,
    sender: row.sender,
    receiver: row.receiver,
    senderNote: row.senderNote,
    receiverNote: row.receiverNote,
    senderCoins: row.senderCoins,
    receiverCoins: row.receiverCoins,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    offeredCards: row.offeredCards.flatMap((slot) => {
      // The copies are read just after the offers. One its owner discarded in between has taken
      // its slot with it, so the list goes on without that card instead of failing whole.
      const copy = slot.userCard as typeof slot.userCard | null;
      if (!copy) return [];
      const card = copy.card;
      const art = resolveCardImage({
        wikiTitle: card.wikiTitle,
        customImageUrl: card.customImageUrl,
        imageUrl: card.imageUrl,
      });
      return {
        userCardId: slot.userCardId,
        side: (slot.side === 'RECEIVER' ? 'RECEIVER' : 'SENDER') as TradeSide,
        card: {
          id: card.id,
          wikiTitle: card.wikiTitle,
          displayTitle: card.displayTitle,
          snippet: card.snippet,
          imageUrl: art.url,
          rarity: card.rarity,
          rarityLabel: RARITY_LABELS[card.rarity],
          raritySlug: RARITY_SLUGS[card.rarity],
          atk: card.atk,
          def: card.def,
          power: computePower(card.atk, card.def, card.rarity),
          pageviews: card.pageviews,
          isSensitive: card.isSensitive,
          variant: { isFullArt: false, isShiny: copy.isShiny },
        },
      };
    }),
  };
}

const TRADE_INCLUDE = {
  sender: { select: { id: true, username: true } },
  receiver: { select: { id: true, username: true } },
  offeredCards: {
    include: {
      userCard: {
        select: {
          isShiny: true,
          card: {
            select: {
              id: true,
              wikiTitle: true,
              displayTitle: true,
              snippet: true,
              imageUrl: true,
              customImageUrl: true,
              rarity: true,
              atk: true,
              def: true,
              pageviews: true,
              isSensitive: true,
            },
          },
        },
      },
    },
    orderBy: [{ side: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.TradeInclude;

type TradeRow = Prisma.TradeGetPayload<{ include: typeof TRADE_INCLUDE }>;

/**
 * The caller's trades split three ways: awaiting their decision, awaiting
 * the other side, and settled history. One query per bucket, newest first.
 */
export async function listTrades(userId: string): Promise<{
  incoming: TradeView[];
  outgoing: TradeView[];
  history: TradeView[];
  historyHasMore: boolean;
}> {
  const [incomingRows, outgoingRows, historyRows] = await Promise.all([
    prisma.trade.findMany({
      where: { receiverId: userId, status: TRADE_PENDING },
      include: TRADE_INCLUDE,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.trade.findMany({
      where: { senderId: userId, status: TRADE_PENDING },
      include: TRADE_INCLUDE,
      orderBy: { createdAt: 'desc' },
    }),
    listTradeHistory(userId),
  ]);
  const incoming = incomingRows.map(toTradeView);
  const outgoing = outgoingRows.map(toTradeView);
  await markCardsForViewer(userId, [
    ...incoming.flatMap((trade) => trade.offeredCards.filter((slot) => slot.side === 'SENDER')),
    ...outgoing.flatMap((trade) => trade.offeredCards.filter((slot) => slot.side === 'RECEIVER')),
  ]);
  return { incoming, outgoing, ...historyRows };
}

const HISTORY_PAGE = 30;

/** Settled trades, newest first, one page from `offset`. */
export async function listTradeHistory(
  userId: string,
  offset = 0,
): Promise<{ history: TradeView[]; historyHasMore: boolean }> {
  const rows = await prisma.trade.findMany({
    where: {
      OR: [{ senderId: userId }, { receiverId: userId }],
      status: { not: TRADE_PENDING },
    },
    include: TRADE_INCLUDE,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    skip: offset,
    take: HISTORY_PAGE + 1,
  });
  return {
    history: rows.slice(0, HISTORY_PAGE).map(toTradeView),
    historyHasMore: rows.length > HISTORY_PAGE,
  };
}

/**
 * Stamp each card the viewer would receive with what they already have:
 * copies owned and a wishlist match. Two grouped reads for the whole list.
 */
async function markCardsForViewer(userId: string, slots: TradeCardView[]): Promise<void> {
  const cardIds = [...new Set(slots.map((slot) => slot.card.id))];
  if (cardIds.length === 0) return;
  const [owned, wished] = await Promise.all([
    prisma.userCard.groupBy({
      by: ['cardId'],
      where: { userId, cardId: { in: cardIds } },
      _count: { _all: true },
    }),
    prisma.profileWishlist.findMany({
      where: { userId, cardId: { in: cardIds } },
      select: { cardId: true },
    }),
  ]);
  const ownedBy = new Map(owned.map((row) => [row.cardId, row._count._all]));
  const wishedIds = new Set(wished.map((row) => row.cardId));
  for (const slot of slots) {
    slot.forYou = {
      owned: ownedBy.get(slot.card.id) ?? 0,
      onWishlist: wishedIds.has(slot.card.id),
    };
  }
}

// ---------------------------------------------------------------------------
// Respond (accept / reject / cancel)
// ---------------------------------------------------------------------------

export type RespondAction = 'ACCEPT' | 'REJECT' | 'CANCEL';

export type RespondResult =
  | {
      kind: 'ok';
      tradeId: string;
      status: string;
      invalidatedTrades: number;
      invalidatedAuctions: number;
    }
  | { kind: 'not_found' }
  | { kind: 'not_pending' }
  | { kind: 'forbidden'; detail: string }
  | { kind: 'stale'; userCardId: string }
  | { kind: 'locked'; userCardId: string }
  | { kind: 'battle_locked'; userCardId: string }
  | { kind: 'favorite'; userCardId: string; side: TradeSide }
  | { kind: 'insufficient_funds'; side: TradeSide }
  | { kind: 'gift_limit'; refusal: GiftRefusal };

/**
 * Move the coin stakes of an accepted trade: each side's quoted coins land
 * with the other side. Guarded debits (`coins >= amount`) so concurrent
 * spends racing the acceptance cannot overdraw; a lost guard throws
 * `FundsShortfall` and the whole transaction rolls back.
 */
async function transferTradeCoins(
  tx: TradeTx,
  trade: {
    id: string;
    senderId: string;
    receiverId: string;
    senderCoins: number;
    receiverCoins: number;
  },
): Promise<void> {
  if (trade.senderCoins > 0) {
    const debit = await tx.user.updateMany({
      where: { id: trade.senderId, coins: { gte: trade.senderCoins } },
      data: { coins: { decrement: trade.senderCoins }, coinReason: coinReason('trade', trade.id) },
    });
    if (debit.count === 0) throw new FundsShortfall('SENDER');
    await tx.user.update({
      where: { id: trade.receiverId },
      data: { coins: { increment: trade.senderCoins }, coinReason: coinReason('trade', trade.id) },
    });
  }
  if (trade.receiverCoins > 0) {
    const debit = await tx.user.updateMany({
      where: { id: trade.receiverId, coins: { gte: trade.receiverCoins } },
      data: {
        coins: { decrement: trade.receiverCoins },
        coinReason: coinReason('trade', trade.id),
      },
    });
    if (debit.count === 0) throw new FundsShortfall('RECEIVER');
    await tx.user.update({
      where: { id: trade.senderId },
      data: {
        coins: { increment: trade.receiverCoins },
        coinReason: coinReason('trade', trade.id),
      },
    });
  }
}

export async function respondTrade(
  callerId: string,
  tradeId: string,
  action: RespondAction,
): Promise<RespondResult> {
  try {
    return await tradeTransaction(async (tx) => {
      let trade = await tx.trade.findUnique({
        where: { id: tradeId },
        include: {
          offeredCards: {
            include: {
              userCard: { select: { id: true, userId: true, cardId: true } },
            },
          },
        },
      });
      if (!trade) return { kind: 'not_found' } as const;
      if (trade.status !== TRADE_PENDING) return { kind: 'not_pending' } as const;

      const now = new Date();
      if (action === 'REJECT') {
        if (callerId !== trade.receiverId) {
          return { kind: 'forbidden', detail: 'Only the receiver can reject a trade.' } as const;
        }
        // Conditional stamp: a concurrent accept/counter wins instead of us
        // flipping a settled trade back to REJECTED.
        const rejected = await tx.trade.updateMany({
          where: { id: tradeId, status: TRADE_PENDING },
          data: { status: TRADE_REJECTED, resolvedAt: now },
        });
        if (rejected.count === 0) return { kind: 'not_pending' } as const;
        return {
          kind: 'ok',
          tradeId,
          status: TRADE_REJECTED,
          invalidatedTrades: 0,
          invalidatedAuctions: 0,
        } as const;
      }

      if (action === 'CANCEL') {
        if (callerId !== trade.senderId) {
          return { kind: 'forbidden', detail: 'Only the sender can cancel a trade.' } as const;
        }
        const cancelled = await tx.trade.updateMany({
          where: { id: tradeId, status: TRADE_PENDING },
          data: { status: TRADE_CANCELLED, resolvedAt: now },
        });
        if (cancelled.count === 0) return { kind: 'not_pending' } as const;
        return {
          kind: 'ok',
          tradeId,
          status: TRADE_CANCELLED,
          invalidatedTrades: 0,
          invalidatedAuctions: 0,
        } as const;
      }

      if (callerId === trade.receiverId && !(await areFriends(tx, trade.senderId, callerId))) {
        return { kind: 'forbidden', detail: 'You can only trade with friends.' } as const;
      }

      // Lock all copies before the final ownership and battle checks. Battle
      // activation takes the same row locks, so either the swap wins first
      // and the battle sees new ownership, or the battle wins and this swap
      // stays pending until it ends.
      const offeredCopyIds = trade.offeredCards.map((slot) => slot.userCardId);
      await lockUserCardRows(tx, offeredCopyIds);
      const currentTrade = await tx.trade.findUnique({
        where: { id: tradeId },
        include: {
          offeredCards: {
            include: {
              userCard: {
                select: {
                  id: true,
                  userId: true,
                  cardId: true,
                  isFavorite: true,
                  card: { select: { id: true, rarity: true } },
                },
              },
            },
          },
        },
      });
      if (!currentTrade) return { kind: 'not_found' } as const;
      if (currentTrade.status !== TRADE_PENDING) return { kind: 'not_pending' } as const;
      trade = currentTrade;

      // ACCEPT - the atomic swap. Re-verify everything inside this
      // transaction: holdings may have moved since the proposal.
      const slots = trade.offeredCards.map((slot) => ({
        userCardId: slot.userCardId,
        side: (slot.side === 'RECEIVER' ? 'RECEIVER' : 'SENDER') as TradeSide,
        ownerId: slot.userCard.userId,
      }));

      if (await hasBattleLockedCopy(tx, offeredCopyIds)) {
        const lockedCopyId = offeredCopyIds.find((id) =>
          slots.some((slot) => slot.userCardId === id),
        );
        return { kind: 'battle_locked', userCardId: lockedCopyId ?? offeredCopyIds[0]! } as const;
      }

      const lockedRows = await tx.auction.findMany({
        where: { userCardId: { in: slots.map((slot) => slot.userCardId) }, status: 'ACTIVE' },
        select: { userCardId: true },
      });
      const locked = new Set(lockedRows.flatMap((row) => row.userCardId ?? []));

      const check = validateAccept({
        status: trade.status,
        senderId: trade.senderId,
        receiverId: trade.receiverId,
        callerId,
        slots,
        lockedCopyIds: locked,
      });
      if (!check.ok) {
        switch (check.reason) {
          case 'NOT_PENDING':
            return { kind: 'not_pending' } as const;
          case 'NOT_RECEIVER':
            return { kind: 'forbidden', detail: 'Only the receiver can accept a trade.' } as const;
          case 'STALE_OWNERSHIP':
            return { kind: 'stale', userCardId: check.userCardId } as const;
          case 'LOCKED_IN_AUCTION':
            return { kind: 'locked', userCardId: check.userCardId } as const;
        }
      }

      // A favourite never moves. Say which side marked it rather than the
      // generic "changed hands" the guarded move below would report.
      const favorite = currentTrade.offeredCards.find((slot) => slot.userCard.isFavorite);
      if (favorite) {
        return {
          kind: 'favorite',
          userCardId: favorite.userCardId,
          side: favorite.side === 'RECEIVER' ? 'RECEIVER' : 'SENDER',
        } as const;
      }

      // The offer stays pending: what is left for gifts comes back tomorrow.
      const refusal = await giftLimitReached(tx, currentTrade, now);
      if (refusal) return { kind: 'gift_limit', refusal } as const;

      // Each side simply receives more rows: duplicates are plain instances,
      // so no fulfilment check is needed before the swap.
      const moves = planSwapMoves({
        senderId: trade.senderId,
        receiverId: trade.receiverId,
        slots,
      });
      for (const move of moves) {
        const moved = await tx.userCard.updateMany({
          where: {
            id: move.userCardId,
            userId: move.fromUserId,
            isFavorite: false,
            inAuction: false,
          },
          // Tags are the previous owner's own labels: they stay behind.
          data: { userId: move.toUserId, tags: [] },
        });
        if (moved.count !== 1) throw new TradeCopyChanged(move.userCardId);
      }
      // Coin stakes move with the cards, in the same commit.
      await transferTradeCoins(tx, trade);
      // Conditional stamp: a concurrent answer wins the race instead of us.
      // A zero count throws so the moves above roll back with it.
      const stamped = await tx.trade.updateMany({
        where: { id: tradeId, status: TRADE_PENDING },
        data: { status: TRADE_ACCEPTED, resolvedAt: now },
      });
      if (stamped.count === 0) throw new TradeRace();

      // Invalidate rival pending trades pinning any swapped copy. The query
      // already scopes to other PENDING trades on the moved copies, so every
      // returned trade id conflicts by construction.
      const movedIds = moves.map((move) => move.userCardId);
      const rivals = await tx.tradeCard.findMany({
        where: {
          userCardId: { in: movedIds },
          tradeId: { not: tradeId },
          trade: { status: TRADE_PENDING },
        },
        select: { tradeId: true },
      });
      const rivalTradeIds = [...new Set(rivals.map((row) => row.tradeId))];
      let invalidatedTrades = 0;
      if (rivalTradeIds.length > 0) {
        const cancelled = await tx.trade.updateMany({
          where: { id: { in: rivalTradeIds }, status: TRADE_PENDING },
          data: { status: TRADE_CANCELLED, receiverNote: CARD_MOVED_NOTE, resolvedAt: now },
        });
        invalidatedTrades = cancelled.count;
      }

      // Cancel live auctions on the swapped copies - a copy that just changed
      // hands cannot stay on the block under the old owner.
      const auctions = await tx.auction.updateMany({
        where: { userCardId: { in: movedIds }, status: 'ACTIVE' },
        data: { status: 'CANCELLED' },
      });

      return {
        kind: 'ok',
        tradeId,
        status: TRADE_ACCEPTED,
        invalidatedTrades,
        invalidatedAuctions: auctions.count,
      } as const;
    });
  } catch (error) {
    if (error instanceof FundsShortfall)
      return { kind: 'insufficient_funds', side: error.side } as const;
    if (error instanceof TradeRace) return { kind: 'not_pending' } as const;
    if (error instanceof TradeCopyChanged)
      return { kind: 'stale', userCardId: error.userCardId } as const;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Counter-offers
// ---------------------------------------------------------------------------

export type CounterTradeResult =
  CreateTradeResult | { kind: 'not_found' } | { kind: 'not_pending' } | { kind: 'forbidden' };

/**
 * Answer a pending proposal with a counter-proposal: the original is
 * rejected (stamped with the counter note) and a fresh trade goes out with
 * the roles swapped - the countering receiver becomes the new sender.
 *
 * Everything commits in one transaction: the original can never stay
 * pending alongside its own counter, and the new offer passes the same
 * ownership, lock and funds guards as any proposal.
 */
export async function counterTrade(
  callerId: string,
  tradeId: string,
  input: TradeProposalInput,
): Promise<CounterTradeResult> {
  try {
    return await tradeTransaction(async (tx) => {
      const trade = await tx.trade.findUnique({
        where: { id: tradeId },
        select: { id: true, status: true, senderId: true, receiverId: true },
      });
      if (!trade) return { kind: 'not_found' } as const;
      if (trade.status !== TRADE_PENDING) return { kind: 'not_pending' } as const;
      if (callerId !== trade.receiverId) return { kind: 'forbidden' } as const;
      // A counter answers the same partner, never redirects the trade.
      if (input.receiverId !== trade.senderId) return { kind: 'forbidden' } as const;

      // A concurrent answer settled it first: no counter goes out.
      const rejected = await tx.trade.updateMany({
        where: { id: tradeId, status: TRADE_PENDING },
        data: { status: TRADE_REJECTED, receiverNote: COUNTER_NOTE, resolvedAt: new Date() },
      });
      if (rejected.count === 0) throw new TradeRace();
      const created = await createTradeInTx(tx, callerId, input, { isReply: true });
      // Any non-ok result must roll back the REJECTED stamp above too: the
      // original offer should stay pending if the counter never went out.
      if (created.kind !== 'ok') throw new CounterCreateFailed(created);
      return created;
    });
  } catch (error) {
    if (error instanceof FundsShortfall)
      return { kind: 'insufficient_funds', side: error.side } as const;
    if (error instanceof TradeRace) return { kind: 'not_pending' } as const;
    if (error instanceof CounterCreateFailed) return error.result;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Public inventory (trade picker + profile collection tab)
// ---------------------------------------------------------------------------

const INVENTORY_LIMIT = 200;
const INVENTORY_MAX_LIMIT = 500;

export interface PublicInventoryCard extends TradeCardView {
  acquiredAt: string | null;
  /** Player tags on the copy (drives the profile tab filter). */
  tags: string[];
  /** False for favourites and copies on the auction block (not offerable). */
  tradable: boolean;
  /** Copies this card stands for, when paging by pile. */
  pileCount?: number;
}

/** `best`: how well the title answers the search. */
export type PublicInventorySort = 'rarity' | 'name' | 'date-added' | 'best';

export interface PublicInventoryQuery {
  q?: string;
  tag?: string | null;
  /** Exact rarity tier, so the trade picker filters the whole inventory. */
  rarity?: RarityTier | null;
  /** Exact collection (VTE set) match on the card's `primaryCategory`. */
  category?: string | null;
  /** Any `primaryCategory` containing this text, ignoring case. */
  categoryText?: string | null;
  /** Leaves out the cards this player already has a copy of. */
  missingFrom?: string | null;
  sort?: PublicInventorySort;
  limit?: number;
  offset?: number;
  /** False leaves out the filter menus (tags and categories). */
  facets?: boolean;
  /** One card per pile (a card and its treatment); limit and offset count piles. */
  piles?: boolean;
}

/** What a pile shows on its one card: how many copies, and the tags of any of them. */
function pileView(pile: string[], tagsOf: Map<string, string[]>) {
  return {
    pileCount: pile.length,
    tags: [...new Set(pile.flatMap((id) => tagsOf.get(id) ?? []))],
  };
}

export async function getPublicInventory(
  userId: string,
  query: PublicInventoryQuery = {},
): Promise<{
  user: { id: string; username: string } | null;
  cards: PublicInventoryCard[];
  totalCount: number;
  pileTotal?: number;
  returnedCount: number;
  userTags: string[];
  /** Distinct collection sets the inventory actually holds. */
  userCollections: string[];
  /** Copies per entry of `userCollections`. */
  userCollectionCounts: Record<string, number>;
}> {
  const tag = query.tag?.trim() ?? '';
  const category = query.category?.trim() ?? '';
  const categoryText = query.categoryText?.trim() ?? '';
  // Preserve the inventory endpoint's established newest-first default for
  // trade pickers; profile collection explicitly requests rarity sorting.
  const sort = query.sort ?? 'date-added';
  const limit = Math.min(
    Math.max(Number.isInteger(query.limit) ? (query.limit as number) : INVENTORY_LIMIT, 1),
    INVENTORY_MAX_LIMIT,
  );
  const offset =
    Number.isInteger(query.offset) && (query.offset as number) > 0 ? (query.offset as number) : 0;

  const rarity = query.rarity ?? null;
  const found = await searchWithin(query.q, { ownedBy: userId });
  const where = {
    userId,
    ...(tag ? { tags: { hasSome: await tagCasings(userId, [tag]) } } : {}),
    ...(category || categoryText || rarity || query.missingFrom
      ? {
          card: {
            ...(category
              ? { primaryCategory: category }
              : categoryText
                ? { primaryCategory: { contains: categoryText, mode: 'insensitive' as const } }
                : {}),
            ...(rarity ? { rarity } : {}),
            ...(query.missingFrom ? { owners: { none: { userId: query.missingFrom } } } : {}),
          },
        }
      : {}),
    ...(found ? { AND: [{ cardId: { in: found } }] } : {}),
  };

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
    },
  });
  if (!user)
    return {
      user: null,
      cards: [],
      totalCount: 0,
      returnedCount: 0,
      userTags: [],
      userCollections: [],
      userCollectionCounts: {},
    };

  const orderBy: Prisma.UserCardOrderByWithRelationInput[] =
    sort === 'name'
      ? [{ card: { displayTitle: 'asc' } }, { id: 'asc' }]
      : sort === 'date-added' || sort === 'best'
        ? [{ acquiredAt: 'desc' }, { id: 'desc' }]
        : [{ card: { rarity: 'desc' } }, { acquiredAt: 'desc' }, { id: 'desc' }];
  const byMatch = found && sort === 'best' ? found : null;
  const listed =
    query.piles || byMatch
      ? await prisma.userCard.findMany({
          where,
          select: { id: true, cardId: true, isShiny: true, tags: true },
          orderBy,
        })
      : [];
  const copies = byMatch ? inFoundOrder(listed, byMatch, (copy) => copy.cardId) : listed;
  const page = byMatch && !query.piles ? copies.slice(offset, offset + limit) : null;
  const window = query.piles ? pileWindow(copies, offset, limit) : null;
  const pileOf = new Map(window?.piles.map((pile) => [pile[0]!, pile]));
  const tagsOf = new Map(copies.map((copy) => [copy.id, copy.tags]));

  const [rows, totalCount, facets] = await Promise.all([
    prisma.userCard.findMany({
      where: window
        ? { userId, id: { in: [...pileOf.keys()] } }
        : page
          ? { userId, id: { in: page.map((copy) => copy.id) } }
          : where,
      select: {
        id: true,
        acquiredAt: true,
        tags: true,
        isFavorite: true,
        isShiny: true,
        inAuction: true,
        card: {
          select: {
            id: true,
            wikiTitle: true,
            displayTitle: true,
            snippet: true,
            extract: true,
            imageUrl: true,
            customImageUrl: true,
            rarity: true,
            atk: true,
            def: true,
            pageviews: true,
            isSensitive: true,
          },
        },
      },
      orderBy,
      ...(window || page ? {} : { skip: offset, take: limit }),
    }),
    prisma.userCard.count({ where }),
    // Later pages ask to go without the filter menus. A page open since before that keeps them.
    query.facets === false ? NO_FACETS : collectionFacets(userId),
  ]);

  return {
    user: { id: user.id, username: user.username },
    cards: (byMatch ? inFoundOrder(rows, byMatch, (row) => row.card.id) : rows).map((row) => {
      const card = row.card;
      const art = resolveCardImage({
        wikiTitle: card.wikiTitle,
        customImageUrl: card.customImageUrl,
        imageUrl: card.imageUrl,
      });
      return {
        userCardId: row.id,
        side: 'SENDER' as TradeSide,
        acquiredAt: row.acquiredAt.toISOString(),
        tags: row.tags,
        ...(window ? pileView(pileOf.get(row.id) ?? [row.id], tagsOf) : {}),
        // Favourites and copies on the auction block can't be traded, so the
        // offer picker greys them out instead of failing after Send.
        tradable: !row.isFavorite && !row.inAuction,
        card: {
          id: card.id,
          wikiTitle: card.wikiTitle,
          displayTitle: card.displayTitle,
          snippet: card.snippet,
          imageUrl: art.url,
          rarity: card.rarity,
          rarityLabel: RARITY_LABELS[card.rarity],
          raritySlug: RARITY_SLUGS[card.rarity],
          atk: card.atk,
          def: card.def,
          power: computePower(card.atk, card.def, card.rarity),
          pageviews: card.pageviews,
          isSensitive: card.isSensitive,
          variant: { isFullArt: false, isShiny: row.isShiny },
        },
      };
    }),
    totalCount,
    ...(window ? { pileTotal: window.pileTotal } : {}),
    returnedCount: rows.length,
    ...facets,
  };
}
