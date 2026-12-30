/**
 * lib/showcase-layouts.ts
 * ---------------------------------------------------------------------------
 * The ways a showcase gallery can arrange its cards, and where each gallery's
 * cards sit in the stored list.
 *
 * A gallery always had four places, stored as `gallery * 4 + place`. Layouts
 * with more cards keep those four where they are, and put the others after the
 * last gallery's four. So no stored showcase had to change, and code that only
 * knows four places still reads and keeps the rest.
 */

export const SHOWCASE_GALLERIES = 10;
/** Places every gallery had before layouts existed. */
const FIRST_PLACES = 4;
/** Most cards any layout holds. */
export const GALLERY_MAX_CARDS = 12;
const EXTRA_PLACES = GALLERY_MAX_CARDS - FIRST_PLACES;
const EXTRA_START = SHOWCASE_GALLERIES * FIRST_PLACES;
/** Length of a stored list with every place of every gallery. */
export const SHOWCASE_STORED_PLACES = SHOWCASE_GALLERIES * GALLERY_MAX_CARDS;

export const SHOWCASE_LAYOUT_IDS = [
  'classic',
  'podium',
  'fan',
  'spotlight',
  'grid',
  'eleven',
  'timeline',
  'chain',
  'cycle',
  'pyramid',
] as const;

export type ShowcaseLayoutId = (typeof SHOWCASE_LAYOUT_IDS)[number];

export interface ShowcaseLayout {
  id: ShowcaseLayoutId;
  name: string;
  /** Places drawn while editing, even when empty. */
  min: number;
  max: number;
  /**
   * Each place has a meaning (first on the podium, goalkeeper), so an empty one
   * stays empty. In the other layouts the cards close up.
   */
  fixed: boolean;
}

export const DEFAULT_SHOWCASE_LAYOUT: ShowcaseLayoutId = 'classic';

export const SHOWCASE_LAYOUTS: readonly ShowcaseLayout[] = [
  { id: 'classic', name: 'Classic', min: 4, max: 4, fixed: true },
  { id: 'podium', name: 'Podium', min: 3, max: 3, fixed: true },
  { id: 'fan', name: 'Fan', min: 3, max: 5, fixed: false },
  { id: 'spotlight', name: 'Spotlight', min: 5, max: 7, fixed: false },
  { id: 'grid', name: 'Grid', min: 6, max: 12, fixed: false },
  { id: 'eleven', name: 'Starting eleven', min: 11, max: 11, fixed: true },
  { id: 'timeline', name: 'Timeline', min: 3, max: 8, fixed: false },
  { id: 'chain', name: 'Cause and effect', min: 3, max: 6, fixed: false },
  { id: 'cycle', name: 'Cycle', min: 3, max: 6, fixed: false },
  { id: 'pyramid', name: 'Pyramid', min: 6, max: 6, fixed: true },
];

export function isShowcaseLayoutId(value: unknown): value is ShowcaseLayoutId {
  return SHOWCASE_LAYOUT_IDS.some((id) => id === value);
}

/** The layout stored for a gallery, or Classic for anything unknown. */
export function showcaseLayout(value: unknown): ShowcaseLayout {
  const id = isShowcaseLayoutId(value) ? value : DEFAULT_SHOWCASE_LAYOUT;
  return SHOWCASE_LAYOUTS.find((layout) => layout.id === id)!;
}

/** Where a gallery's place sits in the stored list. */
export function showcasePlace(gallery: number, place: number): number {
  return place < FIRST_PLACES
    ? gallery * FIRST_PLACES + place
    : EXTRA_START + gallery * EXTRA_PLACES + (place - FIRST_PLACES);
}

/**
 * The places to draw. Visitors see no empty place at the end; while editing, a
 * layout that can grow shows one more place to fill.
 */
export function galleryPlaces<T>(
  layout: ShowcaseLayout,
  cards: readonly (T | null)[],
  editing: boolean,
): (T | null)[] {
  if (layout.fixed) return Array.from({ length: layout.max }, (_, i) => cards[i] ?? null);
  const filled = cards.filter((card) => card !== null).slice(0, layout.max);
  if (!editing) return filled;
  const shown = Math.min(layout.max, Math.max(layout.min, filled.length + 1));
  return Array.from({ length: shown }, (_, i) => filled[i] ?? null);
}

export interface CyclePoint {
  /** -1 (left) to 1 (right). */
  x: number;
  /** 0 (top) to `cycleHeight`. */
  y: number;
}

/** Where the cards of a cycle stand: around a circle, clockwise from the top. */
export function cyclePoints(count: number): CyclePoint[] {
  return Array.from({ length: count }, (_, i) => {
    const turn = (i / count) * 2 * Math.PI;
    return { x: Math.sin(turn), y: 1 - Math.cos(turn) };
  });
}

/** An arrow halfway from each card to the next, with its direction in degrees. */
export function cycleArrows(count: number): (CyclePoint & { angle: number })[] {
  if (count < 2) return [];
  const points = cyclePoints(count);
  return points.map((from, i) => {
    const to = points[(i + 1) % count]!;
    return {
      x: (from.x + to.x) / 2,
      y: (from.y + to.y) / 2,
      angle: (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI,
    };
  });
}

/** How far down the lowest card of a cycle stands, on the scale of `CyclePoint.y`. */
export function cycleHeight(count: number): number {
  return Math.max(0, ...cyclePoints(count).map((point) => point.y));
}
