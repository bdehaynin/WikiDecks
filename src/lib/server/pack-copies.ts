import { randomUUID } from 'node:crypto';
import type { CardVariant } from '@/lib/cards/variants';
import type { Prisma } from '@/generated/prisma/client';

/** Atomically preserve the first player who receives each article as a pack pull. */
export async function markFirstPulls(
  tx: Prisma.TransactionClient,
  userId: string,
  cards: readonly { id: string }[],
  pulledAt = new Date(),
): Promise<void> {
  const cardIds = [...new Set(cards.map((card) => card.id))];
  if (cardIds.length === 0) return;
  // By date, not by player: a first pull stays taken after its player deletes their account.
  await tx.card.updateMany({
    where: { id: { in: cardIds }, firstPulledAt: null },
    data: { firstPulledByUserId: userId, firstPulledAt: pulledAt },
  });
}

/** Allocate IDs before the bulk insert so every revealed slot identifies its exact owned copy. */
export function planPackCopies<T extends { id: string }>(
  userId: string,
  cards: readonly T[],
  variants: readonly CardVariant[],
  editionMonth?: string,
) {
  const copies = cards.map((card) => ({ ...card, userCardId: randomUUID() }));
  return {
    cards: copies,
    data: copies.map((card, index) => ({
      id: card.userCardId,
      userId,
      cardId: card.id,
      isFullArt: false,
      isShiny: variants[index]?.isShiny ?? false,
      ...(editionMonth ? { editionMonth } : {}),
    })),
  };
}
