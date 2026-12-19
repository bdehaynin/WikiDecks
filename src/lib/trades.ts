/**
 * lib/trades.ts
 * ---------------------------------------------------------------------------
 * Direct-trade rules: proposal parsing, acceptance validation and swap
 * planning.
 *
 * Pure module - no I/O, no database - so the safety invariants of the atomic
 * swap are unit-testable. The routes in `src/app/api/trades/*` enforce these
 * rules inside a single Prisma transaction; this file only computes answers
 * from stored state.
 *
 * ## Swap model
 *
 * A trade pins exact owned copies (`UserCard` ids), not catalogue cards.
 * Acceptance moves ownership by rewriting `UserCard.userId` on each pinned
 * copy: SENDER-side copies go to the receiver, RECEIVER-side copies go to
 * the sender. Anything less precise (catalogue ids) could move the wrong
 * copy if holdings changed mid-negotiation.
 *
 * ## Terminal-state discipline
 *
 * Only `PENDING` trades move. Accepting also cancels every *other* pending
 * trade and every active auction touching the swapped copies - a copy can
 * only change hands once, so losers must die rather than dangle.
 */

export const TRADE_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED'] as const;

export type TradeStatus = (typeof TRADE_STATUSES)[number];

export const TRADE_PENDING: TradeStatus = 'PENDING';
export const TRADE_ACCEPTED: TradeStatus = 'ACCEPTED';
export const TRADE_REJECTED: TradeStatus = 'REJECTED';
export const TRADE_CANCELLED: TradeStatus = 'CANCELLED';

export const TRADE_SIDES = ['SENDER', 'RECEIVER'] as const;

export type TradeSide = (typeof TRADE_SIDES)[number];

/** Receiver note stamped on the answered proposal when it is countered. */
export const COUNTER_NOTE = 'Countered with a new offer.';

export const TRADE_NOTE_MAX_LENGTH = 280;

export interface TradeProposalInput {
  receiverId: string;
  senderCardIds: string[];
  receiverCardIds: string[];
  senderNote: string | null;
  /** Wikicoins the sender adds on top of their cards. */
  senderCoins: number;
  /** Wikicoins the receiver is asked to add on top of theirs. */
  receiverCoins: number;
}

export type TradeProposalError =
  | { ok: false; reason: 'RECEIVER_REQUIRED' }
  | { ok: false; reason: 'EMPTY_OFFER' }
  | { ok: false; reason: 'DUPLICATE_CARD'; userCardId: string }
  | { ok: false; reason: 'NOTE_TOO_LONG' }
  | { ok: false; reason: 'BAD_COINS'; side: TradeSide };

/** Coin stakes must be whole non-negative numbers (default 0 = cards only). */
export function parseTradeCoins(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return null;
  return value;
}

/**
 * Parse and normalise a trade-proposal body.
 *
 * Either side may offer nothing, so players can gift a card or add coins
 * without asking for something back. At least one card or coin must move;
 * each side may include any number of cards, with no copy on both sides.
 * Ids are de-duplicated silently within a side is *not* done:
 * repeats are rejected so a double-clicked picker cannot smuggle a copy in
 * twice. Coin stakes ride alongside: whole wikicoins, zero by default.
 */
export function parseTradeProposal(body: {
  receiverId?: unknown;
  senderCardIds?: unknown;
  receiverCardIds?: unknown;
  senderNote?: unknown;
  senderCoins?: unknown;
  receiverCoins?: unknown;
}): { ok: true; input: TradeProposalInput } | TradeProposalError {
  const receiverId = typeof body.receiverId === 'string' ? body.receiverId.trim() : '';
  if (!receiverId) return { ok: false, reason: 'RECEIVER_REQUIRED' };

  const senderCardIds = Array.isArray(body.senderCardIds)
    ? body.senderCardIds.filter(
        (entry): entry is string => typeof entry === 'string' && entry.length > 0,
      )
    : [];
  const receiverCardIds = Array.isArray(body.receiverCardIds)
    ? body.receiverCardIds.filter(
        (entry): entry is string => typeof entry === 'string' && entry.length > 0,
      )
    : [];

  const seen = new Set<string>();
  for (const id of [...senderCardIds, ...receiverCardIds]) {
    if (seen.has(id)) return { ok: false, reason: 'DUPLICATE_CARD', userCardId: id };
    seen.add(id);
  }

  let senderNote: string | null = null;
  if (body.senderNote !== undefined && body.senderNote !== null && body.senderNote !== '') {
    if (typeof body.senderNote !== 'string') return { ok: false, reason: 'NOTE_TOO_LONG' };
    senderNote = body.senderNote.trim() || null;
    if (senderNote !== null && senderNote.length > TRADE_NOTE_MAX_LENGTH) {
      return { ok: false, reason: 'NOTE_TOO_LONG' };
    }
  }

  const senderCoins = parseTradeCoins(body.senderCoins);
  if (senderCoins === null) return { ok: false, reason: 'BAD_COINS', side: 'SENDER' };
  const receiverCoins = parseTradeCoins(body.receiverCoins);
  if (receiverCoins === null) return { ok: false, reason: 'BAD_COINS', side: 'RECEIVER' };
  if (
    senderCardIds.length === 0 &&
    receiverCardIds.length === 0 &&
    senderCoins === 0 &&
    receiverCoins === 0
  ) {
    return { ok: false, reason: 'EMPTY_OFFER' };
  }

  return {
    ok: true,
    input: { receiverId, senderCardIds, receiverCardIds, senderNote, senderCoins, receiverCoins },
  };
}

/** One pinned copy as the swap planner sees it. */
export interface TradeSlot {
  userCardId: string;
  side: TradeSide;
  ownerId: string;
}

/** Why a PENDING trade cannot be accepted right now. */
export type AcceptBlock =
  | { ok: false; reason: 'NOT_PENDING' }
  | { ok: false; reason: 'NOT_RECEIVER' }
  | { ok: false; reason: 'STALE_OWNERSHIP'; userCardId: string }
  | { ok: false; reason: 'LOCKED_IN_AUCTION'; userCardId: string };

/**
 * Decide whether a trade may be accepted.
 *
 * `slots` carries each pinned copy with its *current* owner (read inside the
 * acceptance transaction). `lockedCopyIds` holds copies under an ACTIVE
 * auction. Every slot must still be owned by the side that offered it, and
 * none may be on the auction block - otherwise the swap would steal a copy
 * out from under a live auction.
 */
export function validateAccept(input: {
  status: string;
  senderId: string;
  receiverId: string;
  callerId: string;
  slots: readonly TradeSlot[];
  lockedCopyIds: ReadonlySet<string>;
}): { ok: true } | AcceptBlock {
  const { status, senderId, receiverId, callerId, slots, lockedCopyIds } = input;

  if (status !== TRADE_PENDING) return { ok: false, reason: 'NOT_PENDING' };
  if (callerId !== receiverId) return { ok: false, reason: 'NOT_RECEIVER' };

  for (const slot of slots) {
    const expectedOwner = slot.side === 'SENDER' ? senderId : receiverId;
    if (slot.ownerId !== expectedOwner) {
      return { ok: false, reason: 'STALE_OWNERSHIP', userCardId: slot.userCardId };
    }
    if (lockedCopyIds.has(slot.userCardId)) {
      return { ok: false, reason: 'LOCKED_IN_AUCTION', userCardId: slot.userCardId };
    }
  }
  return { ok: true };
}

/** One ownership rewrite in the swap. */
export interface SwapMove {
  userCardId: string;
  fromUserId: string;
  toUserId: string;
}

/**
 * Plan the ownership rewrites for an accepted trade.
 *
 * SENDER-side copies move sender → receiver; RECEIVER-side copies move
 * receiver → sender. Pure so the direction rule is pinned by tests rather
 * than trusted to update statements.
 */
export function planSwapMoves(input: {
  senderId: string;
  receiverId: string;
  slots: readonly { userCardId: string; side: TradeSide }[];
}): SwapMove[] {
  return input.slots.map((slot) => ({
    userCardId: slot.userCardId,
    fromUserId: slot.side === 'SENDER' ? input.senderId : input.receiverId,
    toUserId: slot.side === 'SENDER' ? input.receiverId : input.senderId,
  }));
}

/**
 * Collect every other proposal that dies with this acceptance: pending
 * trades (not this one) pinning any of the swapped copies.
 *
 * Auction invalidation is handled separately - auctions cancel by copy id,
 * not by trade - so this covers trade-vs-trade conflicts only.
 */
export function conflictingTradeIds(
  swaps: readonly { userCardId: string }[],
  otherPending: readonly { tradeId: string; userCardIds: readonly string[] }[],
): string[] {
  const moved = new Set(swaps.map((move) => move.userCardId));
  const conflicts = new Set<string>();
  for (const other of otherPending) {
    if (other.userCardIds.some((id) => moved.has(id))) conflicts.add(other.tradeId);
  }
  return [...conflicts];
}

/**
 * The toast after sending an offer. A player run by the game answers at
 * once, so the offer may already be accepted or declined - saying "sent"
 * then would send the player to an empty Sent tab.
 */
export function sentOfferNotice(
  outcome: 'PENDING' | 'ACCEPTED' | 'REJECTED',
  username: string,
  isCounter = false,
): { message: string; kind: 'success' | 'info' } {
  if (outcome === 'ACCEPTED') {
    return { message: `${username} accepted your offer. The swap is done.`, kind: 'success' };
  }
  if (outcome === 'REJECTED') {
    return { message: `${username} declined your offer.`, kind: 'info' };
  }
  return {
    message: isCounter ? `Counter-offer sent to ${username}.` : `Trade offer sent to ${username}.`,
    kind: 'success',
  };
}
