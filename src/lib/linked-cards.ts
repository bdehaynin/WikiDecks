/**
 * lib/linked-cards.ts
 *
 * Linked cards: two cards are linked when one's Wikipedia article links to
 * the other's. Pure helpers shared by the server and the card inspector.
 */

import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';

/** Most links read per direction (one MediaWiki page of results). */
export const LINK_FETCH_LIMIT = 500;
/** Most linked cards the inspector lists. */
export const LINKED_CARDS_SHOWN = 12;

export type LinkDirection = 'both' | 'out' | 'in';

export interface LinkedCardView {
  id: string;
  displayTitle: string;
  rarity: RarityTier;
  direction: LinkDirection;
  owned: boolean;
}

/** Spaces and underscores both appear in stored titles; match either. */
export function titleVariants(titles: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const title of titles) {
    const spaced = title.replace(/_/g, ' ').trim();
    if (!spaced) continue;
    out.add(spaced);
    out.add(spaced.replace(/ /g, '_'));
  }
  return [...out];
}

export function linkDirection(
  title: string,
  outgoing: ReadonlySet<string>,
  incoming: ReadonlySet<string>,
): LinkDirection | null {
  const key = title.replace(/_/g, ' ');
  const out = outgoing.has(key);
  const into = incoming.has(key);
  if (out && into) return 'both';
  if (out) return 'out';
  if (into) return 'in';
  return null;
}

/** Owned first, then two-way links, then rarer cards, then by title. */
export function sortLinkedCards(cards: LinkedCardView[]): LinkedCardView[] {
  const rank = (r: RarityTier) => RARITY_TIERS.indexOf(r);
  return [...cards].sort(
    (a, b) =>
      Number(b.owned) - Number(a.owned) ||
      Number(b.direction === 'both') - Number(a.direction === 'both') ||
      rank(b.rarity) - rank(a.rarity) ||
      a.displayTitle.localeCompare(b.displayTitle),
  );
}

export function directionLabel(direction: LinkDirection): string {
  if (direction === 'both') return 'Linked both ways';
  if (direction === 'out') return 'Mentioned in this article';
  return 'Mentions this article';
}

/** Extra attack for a battle card linked to another card in the same deck. */
export const LINKED_ATTACK_BONUS = 0.1;

/** A card's attack in battle: +10% when it is linked to another deck card. */
export function battleAttack(card: { atk: number; linked?: boolean }): number {
  return card.linked ? Math.round(card.atk * (1 + LINKED_ATTACK_BONUS)) : card.atk;
}
