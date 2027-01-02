/**
 * lib/discoveries.ts
 * ---------------------------------------------------------------------------
 * "New" and "World first" markers for freshly opened cards. Pure module.
 *
 * A pulled card is new to the collection when the player owned no copy of
 * that article before the pack. It is a world first when nobody had ever
 * pulled that article from a pack. Only the first slot of an article in a
 * pack carries a marker: a second copy in the same pack is a duplicate.
 *
 * The markers are cosmetic. Ownership and first-pull attribution stay
 * decided by the database writes; these flags only describe the reveal.
 */

import type { DisplayCard } from './card-types';

export interface DiscoveryFlags {
  newToCollection: boolean;
  worldFirst: boolean;
}

/** Index-aligned flags for `keys` (card id or title, one per slot). */
export function discoveryFlags(
  keys: readonly string[],
  owned: ReadonlySet<string>,
  alreadyPulled: ReadonlySet<string>,
): DiscoveryFlags[] {
  const seen = new Set<string>();
  return keys.map((key) => {
    const first = !seen.has(key);
    seen.add(key);
    const newToCollection = first && !owned.has(key);
    return { newToCollection, worldFirst: newToCollection && !alreadyPulled.has(key) };
  });
}

/** Attach the flags onto the cards, leaving unmarked cards untouched. */
export function withDiscoveryFlags<T extends object>(
  cards: readonly T[],
  flags: readonly DiscoveryFlags[],
): T[] {
  return cards.map((card, index) => {
    const flag = flags[index];
    if (!flag?.newToCollection) return card;
    return { ...card, newToCollection: true, ...(flag.worldFirst ? { worldFirst: true } : {}) };
  });
}

/** How many slots of a pack are new to the collection. */
export function countNewCards(cards: readonly object[]): number {
  return cards.filter((card) => (card as { newToCollection?: boolean }).newToCollection).length;
}

/** The marker fields of a flagged card, for payloads that rebuild the card shape. */
export function discoveryFields(card: object | undefined) {
  const flags = card as
    | { newToCollection?: boolean; worldFirst?: boolean; wantedBy?: DisplayCard['wantedBy'] }
    | undefined;
  return {
    ...(flags?.newToCollection ? { newToCollection: true as const } : {}),
    ...(flags?.newToCollection && flags.worldFirst ? { worldFirst: true as const } : {}),
    ...(flags?.wantedBy ? { wantedBy: flags.wantedBy } : {}),
  };
}
