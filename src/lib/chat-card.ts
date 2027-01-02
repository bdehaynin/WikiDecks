/**
 * lib/chat-card.ts
 * ---------------------------------------------------------------------------
 * A card, a lot or a group battle shown in a chat. It travels as its public link, so a copied link works
 * too and nothing extra is stored: the chat draws what it leads to in place of the
 * address.
 */

import type { RarityTier } from './scoring';
import { withoutAddress } from './search-text';
import { PRODUCTION_ORIGIN } from './site';

export interface ChatCard {
  id: string;
  displayTitle: string;
  rarity: RarityTier;
  imageUrl: string | null;
  isSensitive: boolean;
}

/** The public page of a card, or the catalog's address while its window is open. */
const CARD_LINK =
  /https?:\/\/([^\s/]+)\/(?:card\/|catalog\/?\?(?:[^\s#&]*&){0,9}card=)([a-z0-9]{20,40})(?:\/?[?#]\S*|\/|&\S*)?(?!\S)/gi;

const ARTICLE_LINK =
  /https?:\/\/(?:www\.|en\.(?:m\.)?)?wikipedia\.org\/(?:wiki\/|w\/index\.php\?title=)[^\s?#&]\S*/i;

const SITE_LINK = /https?:\/\/([^\s/]+)(\/\S*)?/gi;

const PARTY_LINK = /https?:\/\/([^\s/]+)\/battle\/group\/([A-Z2-9]{6})\/?(?:[?#]\S*)?(?!\S)/gi;

const LOT_LINK = /https?:\/\/([^\s/]+)\/auctions\/?\?lot=([a-z0-9]{20,40})(?:&shared=1)?(?!\S)/gi;

const PRODUCTION_HOST = new URL(PRODUCTION_ORIGIN).host;

function isOurs(linkHost: string, host: string): boolean {
  const at = linkHost.toLowerCase();
  return at === host.toLowerCase() || at === PRODUCTION_HOST || at === `www.${PRODUCTION_HOST}`;
}

function linkIn(pattern: RegExp, content: string, host: string) {
  for (const [link, linkHost, id] of content.matchAll(pattern)) {
    if (isOurs(linkHost!, host)) return { id: id!, link };
  }
  return null;
}

/**
 * A message cut at the addresses of this site, which a tap can follow: a guild invitation, a
 * profile, a recap. Any other address stays plain text.
 */
export function siteLinksIn(content: string, host: string): Array<{ text: string; path?: string }> {
  const parts: Array<{ text: string; path?: string }> = [];
  let from = 0;
  for (const found of content.matchAll(SITE_LINK)) {
    // The full stop or bracket after an address belongs to the sentence.
    const link = found[0].replace(/[.,;:!?)\]'"]+$/, '');
    if (!isOurs(found[1]!.replace(/[.,;:!?)\]'"]+$/, ''), host)) continue;
    const text = link.replace(/^https?:\/\//i, '');
    const path = text.slice(text.indexOf('/')).replace(/^[^/].*$/, '/');
    if (/^\/(?:api\/|[/\\])/i.test(path)) continue;
    if (found.index > from) parts.push({ text: content.slice(from, found.index) });
    parts.push({ text, path });
    from = found.index + link.length;
  }
  if (from < content.length) parts.push({ text: content.slice(from) });
  return parts;
}

/** The first card link of this site in a message, or null. `host` is where the site runs now. */
export function cardLinkIn(content: string, host: string): { cardId: string; link: string } | null {
  const found = linkIn(CARD_LINK, content, host);
  return found && { cardId: found.id, link: found.link };
}

/**
 * The first English Wikipedia article a message links to. Its card is shown if it has one.
 * Two titles to look for when the address ends a sentence: "Pixar." or "Pixar Inc."
 */
export function articleIn(content: string): { titles: string[]; link: string } | null {
  const link = ARTICLE_LINK.exec(content)?.[0];
  if (!link) return null;
  const title = withoutAddress(link);
  const spelled = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
  const titles = [title, title.replace(/[.,;:!?]+$/, '')].map(spelled).filter(Boolean);
  return { titles: [...new Set(titles)], link };
}

export function buildPartyLink(origin: string, code: string): string {
  return `${origin}/battle/group/${code}`;
}

/** The first group battle a message invites to, and its words without the address. */
export function partyInviteIn(
  content: string,
  host: string,
): { code: string; text: string } | null {
  const found = linkIn(PARTY_LINK, content, host);
  if (!found) return null;
  return { code: found.id.toUpperCase(), text: content.replace(found.link, () => '').trim() };
}

/** What a player sends a friend to show them a lot. */
export function lotMessage(origin: string, lot: { id: string; title: string }): string {
  return `${lot.title} is up for auction ${origin}/auctions?lot=${lot.id}`;
}

/** The first lot a message leads to, and its words without the address. */
export function lotIn(content: string, host: string): { lotId: string; text: string } | null {
  const found = linkIn(LOT_LINK, content, host);
  return found && { lotId: found.id, text: content.replace(found.link, () => '').trim() };
}

/** The group code in what a player typed or pasted: the code, or the whole invitation. */
export function groupCodeTyped(text: string): string {
  const upper = text.toUpperCase();
  const pasted =
    /\/BATTLE\/GROUP\/([A-Z2-9]{6})\b/.exec(upper) ?? /\bCODE:? ([A-Z2-9]{6})\b/.exec(upper);
  return pasted ? pasted[1]! : upper.replace(/[^A-Z2-9]/g, '').slice(0, 6);
}

/** What a message says beside the card it shows: its text without the card's address. */
export function textBesideCard(content: string, cardId: string): string {
  for (const [link, , id] of content.matchAll(CARD_LINK)) {
    if (id === cardId) return content.replace(link, () => '').trim();
  }
  const article = articleIn(content);
  return article ? content.replace(article.link, () => '').trim() : content;
}

/** One line for a list of conversations: a card or an invitation reads as one, not as an address. */
export function chatPreview(content: string, host: string): string {
  const shown = cardLinkIn(content, host);
  if (!shown) {
    const invite = partyInviteIn(content, host);
    if (invite) return invite.text || 'Group battle invitation';
    const lot = lotIn(content, host);
    if (lot) return lot.text || 'Showed an auction';
    const article = articleIn(content);
    return article
      ? content.replace(article.link, () => '').trim() || article.titles.at(-1)!
      : content.replace(/https?:\/\//gi, '');
  }
  return textBesideCard(content, shown.cardId) || 'Showed a card';
}
