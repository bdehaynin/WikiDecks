/**
 * lib/sale-notice.ts
 * ---------------------------------------------------------------------------
 * How the "your card sold" notices (email, push and bell) name the buyer and
 * the card. Only the buyer's public username is ever shown; bots read like
 * any other player. Unknown names fall back to neutral words.
 */

export interface SaleNoticeParties {
  /** The winner's public username; null when unknown (account gone). */
  buyerName: string | null;
  /** The card's display title; null when unknown. */
  cardTitle: string | null;
}

/** Longest buyer name and card title shown before they are shortened. */
const BUYER_MAX = 40;
const TITLE_MAX = 80;

/** One line of plain text: no control characters, long values shortened. */
function oneLine(value: string | null, max: number): string | null {
  if (value === null) return null;
  const clean = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length === 0) return null;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}\u2026` : clean;
}

/** The buyer and the card, worded for a sentence such as "X bought Y". */
export function soldNoticeParts(parties: SaleNoticeParties): { buyer: string; card: string } {
  const buyer = oneLine(parties.buyerName, BUYER_MAX);
  const title = oneLine(parties.cardTitle, TITLE_MAX);
  return {
    buyer: buyer ?? 'A player',
    card: title ? `\u201c${title}\u201d` : 'your card',
  };
}

/** The Auction House, filtered on one card so its lot is the first thing shown. */
export function auctionSearchPath(cardTitle: string | null): string {
  const title = cardTitle?.trim();
  return title ? `/auctions?q=${encodeURIComponent(title)}` : '/auctions';
}
