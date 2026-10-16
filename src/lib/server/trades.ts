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

import 'server-only';

import { resolveCardImage } from '@/lib/artwork-overrides';
import { prisma } from '@/lib/prisma';
import { isTransactionConflict } from './transaction-errors';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';
import type { Prisma } from '@/generated/prisma/client';
import { computePower, RARITY_LABELS, RARITY_SLUGS } from '@/lib/scoring';
import {
  planSwapMoves,
  TRADE_ACCEPTED,
  TRADE_CANCELLED,
  TRADE_PENDING,
  TRADE_COUNTERED,
  TRADE_REJECTED,
  validateAccept,
  type TradeProposalInput,
  type TradeSide,
} from '@/lib/trades';

// ---------------------------------------------------------------------------
// Propose
// ---------------------------------------------------------------------------

export type CreateTradeResult =
  | { kind: 'ok'; trade: { id: string } }
  | { kind: 'receiver_not_found' }
  | { kind: 'self_trade' }
  | { kind: 'not_owned'; userCardId: string; side: TradeSide }
  | { kind: 'favorited'; userCardId: string }
  | { kind: 'locked'; userCardId: string }
  | { kind: 'insufficient_funds'; side: TradeSide };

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

/** Retry complete database-only operations after concurrent economy writes. */
async function tradeTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(run, { isolationLevel: 'Serializable' });
    } catch (error) {
      const conflict = isTransactionConflict(error);
      if (!conflict || attempt >= 2) throw error;
    }
  }
}

// Interactive-transaction client: same model delegates as `prisma`, minus
// the transaction entry points. Lets the counter flow reuse the proposal
// core inside one transaction instead of duplicating its guards.
type TradeTx = Pick<typeof prisma, 'user' | 'userCard' | 'auction' | 'trade'>;

async function createTradeInTx(
  tx: TradeTx,
  senderId: string,
  input: TradeProposalInput,
  parentTradeId: string | null = null,
): Promise<CreateTradeResult> {
  if (input.receiverId === senderId) return { kind: 'self_trade' } as const;

  const receiver = await tx.user.findUnique({
    where: { id: input.receiverId },
    select: { id: true },
  });
  if (!receiver) return { kind: 'receiver_not_found' } as const;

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
      isShiny: true,
      card: { select: { atk: true, def: true, rarity: true } },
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

  // Copies change owners by rewriting `UserCard.userId` per instance, so
  // receiving a card already in the collection simply adds another copy.

  // Favorited copies are locked out of every outbound move: starring is
  // an explicit protection against accidental loss.
  const starred = [...byId.values()].find((copy) => copy.isFavorite);
  if (starred) {
    return { kind: 'favorited', userCardId: starred.id } as const;
  }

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

  const trade = await tx.trade.create({
    data: {
      senderId,
      receiverId: input.receiverId,
      status: TRADE_PENDING,
      parentTradeId,
      senderNote: input.senderNote,
      senderCoins: input.senderCoins,
      receiverCoins: input.receiverCoins,
      offeredCards: {
        create: [
          ...input.senderCardIds.map((userCardId) => {
            const copy = byId.get(userCardId)!;
            return {
              userCardId,
              side: 'SENDER',
              snapshotAtk: copy.card.atk,
              snapshotDef: copy.card.def,
              snapshotRarity: copy.card.rarity,
              snapshotIsShiny: copy.isShiny,
            };
          }),
          ...input.receiverCardIds.map((userCardId) => {
            const copy = byId.get(userCardId)!;
            return {
              userCardId,
              side: 'RECEIVER',
              snapshotAtk: copy.card.atk,
              snapshotDef: copy.card.def,
              snapshotRarity: copy.card.rarity,
              snapshotIsShiny: copy.isShiny,
            };
          }),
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
  isShiny: boolean;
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
  };
}

export interface TradeView {
  id: string;
  status: string;
  parentTradeId: string | null;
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
    parentTradeId: row.parentTradeId,
    sender: row.sender,
    receiver: row.receiver,
    senderNote: row.senderNote,
    receiverNote: row.receiverNote,
    senderCoins: row.senderCoins,
    receiverCoins: row.receiverCoins,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    offeredCards: row.offeredCards.map((slot) => {
      const card = slot.userCard.card;
      const atk = slot.snapshotAtk ?? card.atk;
      const def = slot.snapshotDef ?? card.def;
      const rarity = slot.snapshotRarity ?? card.rarity;
      const art = resolveCardImage({
        wikiTitle: card.wikiTitle,
        customImageUrl: card.customImageUrl,
        imageUrl: card.imageUrl,
      });
      return {
        userCardId: slot.userCardId,
        side: (slot.side === 'RECEIVER' ? 'RECEIVER' : 'SENDER') as TradeSide,
        isShiny: slot.snapshotIsShiny ?? slot.userCard.isShiny,
        card: {
          id: card.id,
          wikiTitle: card.wikiTitle,
          displayTitle: card.displayTitle,
          snippet: card.snippet,
          imageUrl: art.url,
          rarity,
          rarityLabel: RARITY_LABELS[rarity],
          raritySlug: RARITY_SLUGS[rarity],
          atk,
          def,
          power: computePower(atk, def, rarity),
          pageviews: card.pageviews,
          isSensitive: card.isSensitive,
        },
      };
    }),
  };
}

const TRADE_INCLUDE = {
  sender: { select: { id: true, username: true } },
  receiver: { select: { id: true, username: true } },
  offeredCards: {
    select: {
      userCardId: true,
      side: true,
      snapshotAtk: true,
      snapshotDef: true,
      snapshotRarity: true,
      snapshotIsShiny: true,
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
    prisma.trade.findMany({
      where: {
        OR: [{ senderId: userId }, { receiverId: userId }],
        status: { not: TRADE_PENDING },
      },
      include: TRADE_INCLUDE,
      orderBy: { updatedAt: 'desc' },
      take: 30,
    }),
  ]);
  return {
    incoming: incomingRows.map(toTradeView),
    outgoing: outgoingRows.map(toTradeView),
    history: historyRows.map(toTradeView),
  };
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
  | { kind: 'favorited'; userCardId: string }
  | { kind: 'locked'; userCardId: string }
  | { kind: 'battle_locked'; userCardId: string }
  | { kind: 'insufficient_funds'; side: TradeSide };

/**
 * Move the coin stakes of an accepted trade: each side's quoted coins land
 * with the other side. Guarded debits (`coins >= amount`) so concurrent
 * spends racing the acceptance cannot overdraw; a lost guard throws
 * `FundsShortfall` and the whole transaction rolls back.
 */
async function transferTradeCoins(
  tx: TradeTx,
  trade: { senderId: string; receiverId: string; senderCoins: number; receiverCoins: number },
): Promise<void> {
  if (trade.senderCoins > 0) {
    const debit = await tx.user.updateMany({
      where: { id: trade.senderId, coins: { gte: trade.senderCoins } },
      data: { coins: { decrement: trade.senderCoins } },
    });
    if (debit.count === 0) throw new FundsShortfall('SENDER');
    await tx.user.update({
      where: { id: trade.receiverId },
      data: { coins: { increment: trade.senderCoins } },
    });
  }
  if (trade.receiverCoins > 0) {
    const debit = await tx.user.updateMany({
      where: { id: trade.receiverId, coins: { gte: trade.receiverCoins } },
      data: { coins: { decrement: trade.receiverCoins } },
    });
    if (debit.count === 0) throw new FundsShortfall('RECEIVER');
    await tx.user.update({
      where: { id: trade.senderId },
      data: { coins: { increment: trade.receiverCoins } },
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
              userCard: { select: { id: true, userId: true, cardId: true, isFavorite: true } },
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
              userCard: { select: { id: true, userId: true, cardId: true, isFavorite: true } },
            },
          },
        },
      });
      if (!currentTrade) return { kind: 'not_found' } as const;
      if (currentTrade.status !== TRADE_PENDING) return { kind: 'not_pending' } as const;
      trade = currentTrade;

      // ACCEPT - the atomic swap. Re-verify everything inside this
      // transaction: holdings may have moved since the proposal. A star added
      // after proposing locks the swap: favoriting protects the copy even
      // against proposals the owner already made.
      const starred = trade.offeredCards.find((slot) => slot.userCard.isFavorite);
      if (starred) {
        return { kind: 'favorited', userCardId: starred.userCardId } as const;
      }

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
      const locked = new Set(lockedRows.map((row) => row.userCardId));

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
          data: { userId: move.toUserId },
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
          data: { status: TRADE_CANCELLED, resolvedAt: now },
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
 * Answer a pending proposal with a linked counter-proposal. Validation and
 * child creation happen before the parent is marked COUNTERED, all in one
 * transaction. Invalid counter details therefore leave the original offer
 * actionable.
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

      const created = await createTradeInTx(tx, callerId, input, tradeId);
      if (created.kind !== 'ok') return created;

      // A concurrent answer settled it first: roll back the child too.
      const countered = await tx.trade.updateMany({
        where: { id: tradeId, status: TRADE_PENDING },
        data: { status: TRADE_COUNTERED, resolvedAt: new Date() },
      });
      if (countered.count === 0) throw new TradeRace();
      return created;
    });
  } catch (error) {
    if (error instanceof FundsShortfall)
      return { kind: 'insufficient_funds', side: error.side } as const;
    if (error instanceof TradeRace) return { kind: 'not_pending' } as const;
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
  /** User-facing reason this particular copy cannot be offered. */
  lockReason: string | null;
}

export type PublicInventorySort = 'rarity' | 'name' | 'date-added';

export interface PublicInventoryQuery {
  q?: string;
  tag?: string | null;
  /** Exact collection (VTE set) match on the card's `primaryCategory`. */
  category?: string | null;
  sort?: PublicInventorySort;
  limit?: number;
  offset?: number;
}

export async function getPublicInventory(
  userId: string,
  query: PublicInventoryQuery = {},
): Promise<{
  user: { id: string; username: string } | null;
  cards: PublicInventoryCard[];
  totalCount: number;
  returnedCount: number;
  userTags: string[];
  /** Distinct collection sets the inventory actually holds. */
  userCollections: string[];
}> {
  const search = query.q?.trim() ?? '';
  const tag = query.tag?.trim() ?? '';
  const category = query.category?.trim() ?? '';
  // Preserve the inventory endpoint's established newest-first default for
  // trade pickers; profile collection explicitly requests rarity sorting.
  const sort = query.sort ?? 'date-added';
  const limit = Math.min(
    Math.max(Number.isInteger(query.limit) ? (query.limit as number) : INVENTORY_LIMIT, 1),
    INVENTORY_MAX_LIMIT,
  );
  const offset =
    Number.isInteger(query.offset) && (query.offset as number) > 0 ? (query.offset as number) : 0;

  const where = {
    userId,
    ...(tag ? { tags: { has: tag } } : {}),
    ...(category ? { card: { primaryCategory: category } } : {}),
    ...(search
      ? {
          OR: [
            { card: { displayTitle: { contains: search, mode: 'insensitive' as const } } },
            { card: { wikiTitle: { contains: search, mode: 'insensitive' as const } } },
            { card: { snippet: { contains: search, mode: 'insensitive' as const } } },
            { card: { primaryCategory: { contains: search, mode: 'insensitive' as const } } },
          ],
        }
      : {}),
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
    };

  const [rows, totalCount, tagRows] = await Promise.all([
    prisma.userCard.findMany({
      where,
      select: {
        id: true,
        acquiredAt: true,
        tags: true,
        isShiny: true,
        isFavorite: true,
        inAuction: true,
        tradeCards: {
          where: { trade: { status: TRADE_PENDING } },
          select: { id: true },
        },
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
      orderBy:
        sort === 'name'
          ? [{ card: { displayTitle: 'asc' } }, { id: 'asc' }]
          : sort === 'date-added'
            ? [{ acquiredAt: 'desc' }, { id: 'desc' }]
            : [{ card: { rarity: 'desc' } }, { acquiredAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: limit,
    }),
    prisma.userCard.count({ where }),
    prisma.userCard.findMany({
      where: { userId },
      select: { tags: true, card: { select: { primaryCategory: true } } },
    }),
  ]);

  const userTags = [...new Set(tagRows.flatMap((row) => row.tags))].sort((a, b) =>
    a.localeCompare(b),
  );
  const userCollections = [
    ...new Set(
      tagRows
        .map((row) => row.card.primaryCategory)
        .filter((entry): entry is string => entry !== null),
    ),
  ].sort((a, b) => a.localeCompare(b));

  return {
    user: { id: user.id, username: user.username },
    cards: rows.map((row) => {
      const card = row.card;
      const art = resolveCardImage({
        wikiTitle: card.wikiTitle,
        customImageUrl: card.customImageUrl,
        imageUrl: card.imageUrl,
      });
      return {
        userCardId: row.id,
        side: 'SENDER' as TradeSide,
        isShiny: row.isShiny,
        acquiredAt: row.acquiredAt.toISOString(),
        tags: row.tags,
        lockReason: row.isFavorite
          ? 'Favorite'
          : row.inAuction
            ? 'Auction'
            : row.tradeCards.length > 0
              ? 'Trade'
              : null,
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
        },
      };
    }),
    totalCount,
    returnedCount: rows.length,
    userTags,
    userCollections,
  };
}
