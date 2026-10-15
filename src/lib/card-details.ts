/** Pure helpers for card details. Q-score recovery inverts the concave DEF curve. */

import { DEF_MAX } from './scoring';

/** Coins granted for recycling (dusting) one owned copy. */
export const DUST_COINS = 1;

/** `localStorage` key for the client-side wishlist. */
export const WISHLIST_STORAGE_KEY = 'wikidecks:wishlist';

export interface WishlistEntry {
  cardId: string;
  /** Whether the player wants a nudge when this card hits the market. */
  notify: boolean;
}

/**
 * Editorial-quality score (0-100) recovered from a card's DEF.
 *
 * Approximate inverse of the rounded DEF formula, so a max-DEF card scores 100 and a
 * min-DEF card scores 0. Non-finite input degrades to 0, never NaN on a card.
 */
export function qScoreFromDef(def: number): number {
  if (typeof def !== 'number' || !Number.isFinite(def)) return 0;
  const fraction = Math.min(1, Math.max(0, def / DEF_MAX));
  return Math.round(10000 * fraction ** (1 / 0.6)) / 100;
}

/** Coins dusting yields. Flat by design: every copy recycles for 1 coin. */
export function dustValue(): number {
  return DUST_COINS;
}

/** Canonical English Wikipedia article URL for a card title. */
export function wikipediaArticleUrl(wikiTitle: string): string {
  return `https://en.wikipedia.org/wiki/${wikiTitle.replace(/ /g, '_')}`;
}

/** CC BY-SA 4.0 attribution line shown under every card's article text. */
export function attributionText(): string {
  return 'Article text: CC BY-SA 4.0 - credits on Wikipedia page.';
}

/**
 * Parse a stored wishlist, tolerating everything: missing storage, corrupt
 * JSON and malformed entries all degrade to an empty list, never a throw -
 * a broken wishlist must not break the modal.
 */
export function parseWishlist(raw: string | null | undefined): WishlistEntry[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is WishlistEntry =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { cardId?: unknown }).cardId === 'string' &&
        typeof (entry as { notify?: unknown }).notify === 'boolean',
    );
  } catch {
    return [];
  }
}

/** Serialise a wishlist for storage. */
export function serialiseWishlist(entries: readonly WishlistEntry[]): string {
  return JSON.stringify(entries);
}

/** True when the card is on the list. */
export function isWishlisted(entries: readonly WishlistEntry[], cardId: string): boolean {
  return entries.some((entry) => entry.cardId === cardId);
}

/**
 * Toggle a card on the list. Adding defaults `notify` to true (the player
 * clicked "want this"); removing drops the entry entirely.
 */
export function toggleWishlist(entries: readonly WishlistEntry[], cardId: string): WishlistEntry[] {
  if (isWishlisted(entries, cardId)) {
    return entries.filter((entry) => entry.cardId !== cardId);
  }
  return [...entries, { cardId, notify: true }];
}

/** Flip the notify preference, leaving absent entries absent. */
export function setWishlistNotify(
  entries: readonly WishlistEntry[],
  cardId: string,
  notify: boolean,
): WishlistEntry[] {
  return entries.map((entry) => (entry.cardId === cardId ? { ...entry, notify } : entry));
}
