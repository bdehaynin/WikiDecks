/**
 * lib/linked-cards.ts
 *
 * Linked cards: two cards are linked when their Wikipedia articles are closely
 * tied, not merely when one links to the other. Pure helpers shared by the
 * server and the card inspector.
 */

import type { RarityTier } from '@/lib/scoring';

/** Linked cards the inspector lists before its "Show more" button. */
export const LINKED_CARDS_SHOWN = 12;
/** Most linked cards one card has: past this, even a long article's links are passing ones. */
export const LINKED_CARDS_MAX = 30;

export interface LinkedCardView {
  id: string;
  displayTitle: string;
  rarity: RarityTier;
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

/** Owned first, then the closest; each half keeps the order it came in. */
export function ownedFirst<T extends { owned: boolean }>(cards: T[]): T[] {
  return [...cards.filter((card) => card.owned), ...cards.filter((card) => !card.owned)];
}
