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
import type { Prisma } from '@/generated/prisma/client';
import { computePower, RARITY_LABELS, RARITY_SLUGS } from '@/lib/scoring';
import {
  planSwapMoves,
  TRADE_ACCEPTED,
  TRADE_CANCELLED,
  TRADE_PENDING,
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
  | { kind: 'locked'; userCardId: string };

export async function createTrade(
  senderId: string,
  input: TradeProposalInput,
): Promise<CreateTradeResult> {
  if (input.receiverId === senderId) return { kind: 'self_trade' };

  return prisma.$transaction(async (tx) => {
    const receiver = await tx.user.findUnique({
      where: { id: input.receiverId },
      select: { id: true },
    });
    if (!receiver) return { kind: 'receiver_not_found' } as const;

    const copies = await tx.userCard.findMany({
      where: { id: { in: [...input.senderCardIds, ...input.receiverCardIds] } },
      select: { id: true, userId: true, cardId: true, inAuction: true, isFavorite: true },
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
        senderNote: input.senderNote,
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
  });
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
  sender: { id: string; username: string };
  receiver: { id: string; username: string };
  senderNote: string | null;
  receiverNote: string | null;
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
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    offeredCards: row.offeredCards.map((slot) => {
      const card = slot.userCard.card;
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
  | { kind: 'locked'; userCardId: string };

export async function respondTrade(
  callerId: string,
  tradeId: string,
  action: RespondAction,
): Promise<RespondResult> {
  return prisma.$transaction(async (tx) => {
    const trade = await tx.trade.findUnique({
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
      await tx.trade.update({
        where: { id: tradeId },
        data: { status: TRADE_REJECTED, resolvedAt: now },
      });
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
      await tx.trade.update({
        where: { id: tradeId },
        data: { status: TRADE_CANCELLED, resolvedAt: now },
      });
      return {
        kind: 'ok',
        tradeId,
        status: TRADE_CANCELLED,
        invalidatedTrades: 0,
        invalidatedAuctions: 0,
      } as const;
    }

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
    const moves = planSwapMoves({ senderId: trade.senderId, receiverId: trade.receiverId, slots });
    for (const move of moves) {
      await tx.userCard.update({
        where: { id: move.userCardId },
        data: { userId: move.toUserId },
      });
    }
    await tx.trade.update({
      where: { id: tradeId },
      data: { status: TRADE_ACCEPTED, resolvedAt: now },
    });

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
}

export interface PublicInventoryQuery {
  q?: string;
  tag?: string | null;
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
}> {
  const search = query.q?.trim() ?? '';
  const tag = query.tag?.trim() ?? '';
  const limit = Math.min(
    Math.max(Number.isInteger(query.limit) ? (query.limit as number) : INVENTORY_LIMIT, 1),
    INVENTORY_MAX_LIMIT,
  );
  const offset =
    Number.isInteger(query.offset) && (query.offset as number) > 0 ? (query.offset as number) : 0;

  const where = {
    userId,
    ...(tag ? { tags: { has: tag } } : {}),
    ...(search
      ? {
          OR: [
            { card: { displayTitle: { contains: search, mode: 'insensitive' as const } } },
            { card: { wikiTitle: { contains: search, mode: 'insensitive' as const } } },
            { card: { snippet: { contains: search, mode: 'insensitive' as const } } },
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
  if (!user) return { user: null, cards: [], totalCount: 0, returnedCount: 0, userTags: [] };

  const [rows, totalCount, tagRows] = await Promise.all([
    prisma.userCard.findMany({
      where,
      select: {
        id: true,
        acquiredAt: true,
        tags: true,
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
      orderBy: { acquiredAt: 'desc' },
      skip: offset,
      take: limit,
    }),
    prisma.userCard.count({ where }),
    prisma.userCard.findMany({
      where: { userId },
      select: { tags: true },
    }),
  ]);

  const userTags = [...new Set(tagRows.flatMap((row) => row.tags))].sort((a, b) =>
    a.localeCompare(b),
  );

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
        acquiredAt: row.acquiredAt.toISOString(),
        tags: row.tags,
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
  };
}
