export interface SpareCopy {
  id: string;
  cardId: string;
  isShiny: boolean;
  isFavorite: boolean;
  inAuction: boolean;
  /** Offered in a trade, or on display in the owner's profile. */
  taken: boolean;
}

/**
 * The copy "Give" sends for each card, as card id to copy id: a spare that nothing holds, and
 * a plain one before a shiny one. `inBattle` is asked once, about the copies that could go.
 */
export async function copiesToGive(
  copies: readonly SpareCopy[],
  inBattle: (copyIds: string[]) => Promise<ReadonlySet<string>>,
): Promise<Map<string, string>> {
  const owned = new Map<string, number>();
  for (const copy of copies) owned.set(copy.cardId, (owned.get(copy.cardId) ?? 0) + 1);
  const spares = copies
    .filter((copy) => (owned.get(copy.cardId) ?? 0) >= 2)
    .filter((copy) => !copy.inAuction && !copy.isFavorite && !copy.taken)
    .sort((a, b) => Number(a.isShiny) - Number(b.isShiny));
  const chosen = new Map<string, string>();
  if (spares.length === 0) return chosen;
  const fighting = await inBattle(spares.map((copy) => copy.id));
  for (const copy of spares)
    if (!chosen.has(copy.cardId) && !fighting.has(copy.id)) chosen.set(copy.cardId, copy.id);
  return chosen;
}
