/** Collection completion tracks distinct encyclopedia entries, not copies. */
export function countDistinctOwnedCards(cardIds: readonly string[]): number {
  return new Set(cardIds).size;
}
