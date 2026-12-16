/**
 * lib/album.ts
 * ---------------------------------------------------------------------------
 * Small, pure helpers behind the collection album: which slots to show
 * (all, missing or owned) and how far the next milestone is. Milestones
 * sit at a quarter, half, three quarters and the full set, so a long set
 * always has a near goal in view.
 */

export type AlbumFilter = 'all' | 'missing' | 'owned';

export const ALBUM_MILESTONES = [25, 50, 75, 100] as const;

export function filterAlbumSlots<T extends { owned: boolean }>(
  cards: readonly T[],
  filter: AlbumFilter,
): T[] {
  if (filter === 'owned') return cards.filter((card) => card.owned);
  if (filter === 'missing') return cards.filter((card) => !card.owned);
  return [...cards];
}

export function countAlbumSlots(cards: readonly { owned: boolean }[]): Record<AlbumFilter, number> {
  const owned = cards.reduce((sum, card) => sum + (card.owned ? 1 : 0), 0);
  return { all: cards.length, owned, missing: cards.length - owned };
}

export interface AlbumMilestone {
  /** The next milestone percent, or null once the set is complete. */
  percent: number | null;
  /** Cards still needed to reach it (0 when complete). */
  cardsToGo: number;
}

/** The nearest milestone the player has not reached yet. */
export function nextAlbumMilestone(owned: number, total: number): AlbumMilestone {
  if (total <= 0 || owned >= total) return { percent: null, cardsToGo: 0 };
  for (const percent of ALBUM_MILESTONES) {
    const needed = Math.ceil((total * percent) / 100);
    if (owned < needed) return { percent, cardsToGo: needed - owned };
  }
  return { percent: 100, cardsToGo: total - owned };
}

/** One short line for the album header, e.g. "3 more cards to reach 50%". */
export function albumMilestoneLine(owned: number, total: number): string {
  const next = nextAlbumMilestone(owned, total);
  if (next.percent === null) return 'Set complete. Every slot is filled.';
  const cards = `${next.cardsToGo} more card${next.cardsToGo === 1 ? '' : 's'}`;
  return next.percent === 100
    ? `${cards} to complete the set`
    : `${cards} to reach ${next.percent}%`;
}
