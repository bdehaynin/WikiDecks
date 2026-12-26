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
 * a plain one before a shiny one. `inBattle` is asked only about copies that could go.
 */
export async function copiesToGive(
  copies: readonly SpareCopy[],
  inBattle: (copyId: string) => Promise<boolean>,
): Promise<Map<string, string>> {
  const owned = new Map<string, number>();
  for (const copy of copies) owned.set(copy.cardId, (owned.get(copy.cardId) ?? 0) + 1);
  const chosen = new Map<string, string>();
  for (const copy of [...copies].sort((a, b) => Number(a.isShiny) - Number(b.isShiny))) {
    if (chosen.has(copy.cardId) || (owned.get(copy.cardId) ?? 0) < 2) continue;
    if (copy.inAuction || copy.isFavorite || copy.taken) continue;
    if (!(await inBattle(copy.id))) chosen.set(copy.cardId, copy.id);
  }
  return chosen;
}
