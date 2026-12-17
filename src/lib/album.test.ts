import { describe, expect, it } from 'vitest';

import { albumMilestoneLine, countAlbumSlots, filterAlbumSlots, nextAlbumMilestone } from './album';

const cards = [
  { id: 'a', owned: true },
  { id: 'b', owned: false },
  { id: 'c', owned: false },
];

describe('album helpers', () => {
  it('filters and counts slots', () => {
    expect(filterAlbumSlots(cards, 'all').map((card) => card.id)).toEqual(['a', 'b', 'c']);
    expect(filterAlbumSlots(cards, 'owned').map((card) => card.id)).toEqual(['a']);
    expect(filterAlbumSlots(cards, 'missing').map((card) => card.id)).toEqual(['b', 'c']);
    expect(countAlbumSlots(cards)).toEqual({ all: 3, owned: 1, missing: 2 });
  });

  it('points at the nearest milestone not reached yet', () => {
    expect(nextAlbumMilestone(0, 20)).toEqual({ percent: 25, cardsToGo: 5 });
    expect(nextAlbumMilestone(5, 20)).toEqual({ percent: 50, cardsToGo: 5 });
    expect(nextAlbumMilestone(19, 20)).toEqual({ percent: 100, cardsToGo: 1 });
    expect(nextAlbumMilestone(20, 20)).toEqual({ percent: null, cardsToGo: 0 });
    expect(nextAlbumMilestone(0, 0)).toEqual({ percent: null, cardsToGo: 0 });
  });

  it('words the milestone line', () => {
    expect(albumMilestoneLine(4, 20)).toBe('1 more card to reach 25%');
    expect(albumMilestoneLine(16, 20)).toBe('4 more cards to complete the set');
    expect(albumMilestoneLine(20, 20)).toBe('Set complete. Every slot is filled.');
  });
});
