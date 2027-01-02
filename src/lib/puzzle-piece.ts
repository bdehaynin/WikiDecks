/**
 * lib/puzzle-piece.ts
 * ---------------------------------------------------------------------------
 * The puzzle piece a card shows in place of a picture: card-shaped, tilted like
 * the front card of the logo, with the wordmark's "W" (Nunito 900) cut out of it.
 * Shared by the cards and the share picture, which draws raw SVG only.
 */
export const PUZZLE_PIECE = {
  viewBox: '0 0 100 100',
  transform: 'rotate(-6 50 50)',
  /** Fill with `evenodd`, or the letter is not cut out. */
  path: 'M28 11H44.5A8 8 0 1 0 55.5 11H72A8 8 0 0 1 80 19V44.5A8 8 0 1 1 80 55.5V81A8 8 0 0 1 72 89H55.5A8 8 0 1 0 44.5 89H28A8 8 0 0 1 20 81V55.5A8 8 0 1 1 20 44.5V19A8 8 0 0 1 28 11ZM40.3 65.5Q38.7 65.5 37.7 64.8Q36.7 64 36.2 62.4L27.8 39.1Q27.1 37.2 28 35.8Q29 34.5 31.3 34.5Q32.9 34.5 33.8 35.2Q34.7 36 35.2 37.6L40.6 53.8L46.4 37.6Q47 36 47.9 35.2Q48.8 34.5 50.3 34.5Q51.7 34.5 52.5 35.2Q53.4 36 54 37.6L59.5 54.2L65.2 37.6Q65.7 36 66.6 35.2Q67.5 34.5 69.1 34.5Q71.1 34.5 72 35.8Q72.9 37.2 72.2 39.1L63.7 62.5Q63.2 64 62.2 64.8Q61.2 65.5 59.7 65.5Q58 65.5 57.1 64.8Q56.1 64 55.5 62.4L50 46.9L44.4 62.5Q43.8 64 42.8 64.8Q41.9 65.5 40.3 65.5Z',
} as const;
