/**
 * lib/progressive-pack-opening.ts
 * ---------------------------------------------------------------------------
 * Glue for panels that start a pack's reveal at the click, before the server
 * has answered: the provisional `PackOpening` the screen mounts with, and the
 * finished one saved for resume once every card is in.
 */

import type { DisplayCard } from './card-types';
import type { CardVariant } from './cards/variants';
import {
  createPackCardFeed,
  placeholderPackCards,
  type PackCardFeedController,
} from './pack-card-feed';
import type { PackDefinition, PackOpening } from './packs';
import type { RarityTier } from './scoring';

export interface ProgressiveOpening {
  /** Mount the reveal with this; it never changes identity during the reveal. */
  opening: PackOpening;
  controller: PackCardFeedController;
}

function openingKey(): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `opening-${random}`;
}

/** A reveal that can start now: placeholder cards plus the feed that will fill them. */
export function startProgressiveOpening(pack: PackDefinition): ProgressiveOpening {
  const seed = openingKey();
  return {
    opening: {
      pack,
      seed,
      cards: placeholderPackCards(pack.cardCount, seed),
      deliveredRarities: [],
      requestedRarities: [],
      variants: [],
      downgraded: false,
      source: 'database',
      notice: null,
    },
    controller: createPackCardFeed(pack.cardCount),
  };
}

/** The same opening with its real cards, for resume after a reload. */
export function completedOpening(
  provisional: PackOpening,
  slots: ReadonlyArray<{ rarity: RarityTier; variant: CardVariant; card: DisplayCard }>,
): PackOpening {
  const rarities = slots.map((slot) => slot.rarity);
  return {
    ...provisional,
    cards: slots.map((slot) => slot.card),
    deliveredRarities: rarities,
    requestedRarities: rarities,
    variants: slots.map((slot) => slot.variant),
  };
}
