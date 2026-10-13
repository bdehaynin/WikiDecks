import { randomUUID } from 'node:crypto';
import type { CardVariant } from '@/lib/cards/variants';

/** Allocate IDs before the bulk insert so every revealed slot identifies its exact owned copy. */
export function planPackCopies<T extends { id: string }>(
  userId: string,
  cards: readonly T[],
  variants: readonly CardVariant[],
) {
  const copies = cards.map((card) => ({ ...card, userCardId: randomUUID() }));
  return {
    cards: copies,
    data: copies.map((card, index) => ({
      id: card.userCardId,
      userId,
      cardId: card.id,
      isFullArt: variants[index]?.isFullArt ?? false,
      isShiny: variants[index]?.isShiny ?? false,
    })),
  };
}
