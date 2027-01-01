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

import { formatCount, formatWikicoins } from './format';
import { activeSeason } from './seasons';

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

/** Receiver note stamped on offers cancelled because a pinned copy moved. */
export const CARD_MOVED_NOTE = 'A card in this offer changed hands.';

/**
 * Receiver note on offers closed by the old 7-day answer window. Offers no
 * longer expire (owner's rule, 2026-12-19); the note stays so history
 * still labels the ones that did.
 */
export const EXPIRED_NOTE = 'Expired without an answer.';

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
    return { message: `${username} accepted your offer.`, kind: 'success' };
  }
  if (outcome === 'REJECTED') {
    return { message: `${username} declined your offer.`, kind: 'info' };
  }
  return {
    message: isCounter ? `Counter-offer sent to ${username}.` : `Trade offer sent to ${username}.`,
    kind: 'success',
  };
}

export type TradeTone = 'pending' | 'done' | 'declined' | 'muted';

/**
 * How a trade's state reads to a player: a plain label plus, for an offer
 * that ended on its own, the reason. Stored statuses stay coarse (a counter
 * is a REJECTED row with the counter note), so the notes decide the words.
 */
export function tradeOutcome(
  status: string,
  receiverNote: string | null,
): { label: string; tone: TradeTone; reason: string | null } {
  if (status === TRADE_PENDING) return { label: 'Pending', tone: 'pending', reason: null };
  if (status === TRADE_ACCEPTED) return { label: 'Completed', tone: 'done', reason: null };
  if (status === TRADE_REJECTED) {
    return receiverNote === COUNTER_NOTE
      ? { label: 'Countered', tone: 'pending', reason: null }
      : { label: 'Declined', tone: 'declined', reason: null };
  }
  if (receiverNote === CARD_MOVED_NOTE) {
    return {
      label: 'Cancelled',
      tone: 'muted',
      reason: 'Cancelled automatically: a card in this offer changed hands.',
    };
  }
  if (receiverNote === EXPIRED_NOTE) {
    return {
      label: 'Expired',
      tone: 'muted',
      reason: 'No answer within 7 days.',
    };
  }
  return { label: 'Cancelled', tone: 'muted', reason: null };
}

/** Column headings: past tense once the swap really happened. */
export function tradeSideTitles(status: string): { give: string; receive: string } {
  return status === TRADE_ACCEPTED
    ? { give: 'You gave', receive: 'You received' }
    : { give: 'You give', receive: 'You receive' };
}

/** Copies of the same card on one side, shown once with a count. A shiny is not a plain copy. */
export function groupCopies<
  T extends { card: { id: string; variant?: { isShiny: boolean } | null } },
>(slots: readonly T[]): Array<{ slot: T; count: number }> {
  const groups = new Map<string, { slot: T; count: number }>();
  for (const slot of slots) {
    const key = `${slot.card.id}:${slot.card.variant?.isShiny ? 'shiny' : ''}`;
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { slot, count: 1 });
  }
  return [...groups.values()];
}

/** "2 cards and 50 WikiCoins" - what one side of an offer holds, in words. */
export function offerContents(cardCount: number, coins: number): string {
  const parts: string[] = [];
  if (cardCount > 0) parts.push(formatCount(cardCount, 'card'));
  if (coins > 0) parts.push(formatWikicoins(coins));
  return parts.length > 0 ? parts.join(' and ') : 'nothing';
}

/** An offer on one line, for the player who got it. */
export function offerLine(give: string, ask: string): string {
  if (ask === 'nothing') return `A gift for you: ${give}.`;
  if (give === 'nothing') return `They ask for ${ask} and give nothing back.`;
  return `They give ${give} for ${ask} of yours.`;
}

/** What an accepted offer brought its sender, by name while the names fit on a line. */
export function tradeBrought(titles: string[], coins: number): string {
  if (titles.length === 0 && coins === 0) return 'See it in your trade history.';
  if (titles.length > 3) return `You received ${offerContents(titles.length, coins)}.`;
  const parts = coins > 0 ? [...titles, formatWikicoins(coins)] : titles;
  const last = parts.at(-1);
  return parts.length === 1
    ? `You received ${last}.`
    : `You received ${parts.slice(0, -1).join(', ')} and ${last}.`;
}

// ---------------------------------------------------------------------------
// Offer screen helpers
// ---------------------------------------------------------------------------

/**
 * Anti-spam: how many offers one player may leave waiting at once, towards
 * one partner and overall. A counter-offer answers an offer, so it never
 * counts against these. Game rules: the owner can change them.
 */
export const TRADE_PENDING_PER_PLAYER = 3;
export const TRADE_PENDING_TOTAL = 20;

/** One-tap starters for the offer message. */
const TRADE_NOTE_PRESETS: readonly string[] = [
  'For your set',
  'Fair swap?',
  'Thanks for the last trade!',
];

/** The starters on `date`: a greeting comes first while the holiday season runs. */
export function tradeNotePresets(date: Date): readonly string[] {
  if (activeSeason(date)?.id !== 'holidays') return TRADE_NOTE_PRESETS;
  // Two days after Christmas, people wish each other the new year.
  const newYear = date.getMonth() === 0 || date.getDate() >= 27;
  return [newYear ? 'Happy New Year!' : 'Merry Christmas!', ...TRADE_NOTE_PRESETS];
}

/**
 * An offer with nothing on one side is a gift. From the viewer's side:
 * `to-you` when they give nothing, `from-you` when they get nothing.
 */
export function giftDirection(
  give: { cards: number; coins: number },
  receive: { cards: number; coins: number },
): 'to-you' | 'from-you' | null {
  const gives = give.cards + give.coins > 0;
  const receives = receive.cards + receive.coins > 0;
  if (gives && !receives) return 'from-you';
  if (!gives && receives) return 'to-you';
  return null;
}

/** Above this ratio, one side of an offer counts as clearly worth more. */
export const TRADE_BALANCE_RATIO = 1.3;

/**
 * Compare the estimated value of both sides (cards at their usual price,
 * plus coins). Informational only: nothing blocks an uneven offer.
 */
export function tradeBalance(
  giveValue: number,
  receiveValue: number,
): { tone: 'fair' | 'uneven'; label: string; giveShare: number } {
  const total = giveValue + receiveValue;
  const giveShare = total > 0 ? giveValue / total : 0.5;
  const low = Math.max(1, Math.min(giveValue, receiveValue));
  const high = Math.max(giveValue, receiveValue);
  if (high / low <= TRADE_BALANCE_RATIO) {
    return { tone: 'fair', label: 'Looks fair', giveShare };
  }
  return {
    tone: 'uneven',
    label: giveValue > receiveValue ? 'You give more' : 'You get more',
    giveShare,
  };
}
