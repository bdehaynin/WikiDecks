/**
 * lib/chat-card.ts
 * ---------------------------------------------------------------------------
 * A card shown in a chat. It travels as the card's public link, so a copied link works too and
 * nothing extra is stored: the chat draws the card in place of the address.
 */

import type { RarityTier } from './scoring';
import { PRODUCTION_ORIGIN } from './site';

export interface ChatCard {
  id: string;
  displayTitle: string;
  rarity: RarityTier;
  imageUrl: string | null;
  isSensitive: boolean;
}

const CARD_LINK = /https?:\/\/([^\s/]+)\/card\/([a-z0-9]{20,40})\/?(?:[?#]\S*)?(?!\S)/gi;

const PRODUCTION_HOST = new URL(PRODUCTION_ORIGIN).host;

/** The first card link of this site in a message, or null. `host` is where the site runs now. */
export function cardLinkIn(content: string, host: string): { cardId: string; link: string } | null {
  for (const [link, linkHost, cardId] of content.matchAll(CARD_LINK)) {
    const at = linkHost!.toLowerCase();
    if (at === host.toLowerCase() || at === PRODUCTION_HOST || at === `www.${PRODUCTION_HOST}`) {
      return { cardId: cardId!, link };
    }
  }
  return null;
}

/** What a message says beside the card it shows: its text without the card's address. */
export function textBesideCard(content: string, cardId: string): string {
  for (const [link, , id] of content.matchAll(CARD_LINK)) {
    if (id === cardId) return content.replace(link, () => '').trim();
  }
  return content;
}

/** One line for a list of conversations: a card reads as one, not as an address. */
export function chatPreview(content: string, host: string): string {
  const shown = cardLinkIn(content, host);
  if (!shown) return content;
  return textBesideCard(content, shown.cardId) || 'Showed a card';
}
