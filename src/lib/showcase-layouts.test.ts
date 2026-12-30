import { describe, expect, it } from 'vitest';

import { parseGalleryUpdate } from './showcase';
import {
  GALLERY_MAX_CARDS,
  SHOWCASE_GALLERIES,
  SHOWCASE_LAYOUTS,
  SHOWCASE_LAYOUT_IDS,
  SHOWCASE_STORED_PLACES,
  cycleArrows,
  cycleHeight,
  cyclePoints,
  galleryPlaces,
  showcaseLayout,
  showcasePlace,
} from './showcase-layouts';

describe('showcase layouts', () => {
  it('describes every layout once, within the stored places', () => {
    expect(SHOWCASE_LAYOUTS.map((layout) => layout.id)).toEqual([...SHOWCASE_LAYOUT_IDS]);
    for (const layout of SHOWCASE_LAYOUTS) {
      expect(layout.min).toBeLessThanOrEqual(layout.max);
      expect(layout.max).toBeLessThanOrEqual(GALLERY_MAX_CARDS);
    }
  });

  it('falls back to Classic for a layout it does not know', () => {
    expect(showcaseLayout(undefined).id).toBe('classic');
    expect(showcaseLayout('mosaic').id).toBe('classic');
  });

  it('gives every place its own spot and keeps the first four where they always were', () => {
    const spots = Array.from({ length: SHOWCASE_GALLERIES }, (_, gallery) =>
      Array.from({ length: GALLERY_MAX_CARDS }, (_, place) => showcasePlace(gallery, place)),
    );
    expect(spots[0]!.slice(0, 4)).toEqual([0, 1, 2, 3]);
    expect(spots[9]!.slice(0, 4)).toEqual([36, 37, 38, 39]);
    const all = spots.flat();
    expect(new Set(all).size).toBe(SHOWCASE_STORED_PLACES);
    expect(Math.max(...all)).toBe(SHOWCASE_STORED_PLACES - 1);
  });

  it('keeps the gap on a podium and closes it in a fan', () => {
    const cards = ['a', null, 'c'];
    expect(galleryPlaces(showcaseLayout('podium'), cards, false)).toEqual(['a', null, 'c']);
    expect(galleryPlaces(showcaseLayout('fan'), cards, false)).toEqual(['a', 'c']);
  });

  it('offers one more place while editing, up to the most the layout holds', () => {
    const fan = showcaseLayout('fan');
    expect(galleryPlaces(fan, [], true)).toHaveLength(3);
    expect(galleryPlaces(fan, ['a', 'b', 'c'], true)).toEqual(['a', 'b', 'c', null]);
    expect(galleryPlaces(fan, ['a', 'b', 'c', 'd', 'e', 'f'], true)).toHaveLength(5);
  });

  it('sets a cycle clockwise from the top, with an arrow to the next card', () => {
    const [top, right, bottom, left] = cyclePoints(4);
    expect(top).toEqual({ x: 0, y: 0 });
    expect(right!.x).toBeCloseTo(1);
    expect(bottom!.y).toBeCloseTo(2);
    expect(left!.x).toBeCloseTo(-1);
    expect(cycleHeight(3)).toBeCloseTo(1.5);
    expect(cycleArrows(1)).toEqual([]);
    expect(cycleArrows(4)[0]!.angle).toBeCloseTo(45);
  });
});

describe('parseGalleryUpdate', () => {
  it('reads what was sent and leaves the rest out', () => {
    expect(parseGalleryUpdate({ index: 1, name: 'Space' })).toEqual({ index: 1, name: 'Space' });
    expect(parseGalleryUpdate({ index: 0, layout: 'fan', cardIds: ['a', '', 'b'] })).toEqual({
      index: 0,
      layout: 'fan',
      cardIds: ['a', '', 'b'],
    });
  });

  it.each([
    null,
    {},
    { index: 10 },
    { index: -1 },
    { index: 0.5 },
    { index: 0, name: 4 },
    { index: 0, layout: 'mosaic' },
    { index: 0, cardIds: ['a', 'a'] },
    { index: 0, cardIds: ['a', 4] },
    { index: 0, cardIds: Array.from({ length: 13 }, (_, i) => `c${i}`) },
  ])('refuses %j', (body) => {
    expect(parseGalleryUpdate(body)).toBeNull();
  });
});
