/**
 * lib/touch-tilt.ts
 * ---------------------------------------------------------------------------
 * Tells a finger tilting the card in the details window from one scrolling
 * the window, since both start on the card.
 */

/** Travel (px) under which a finger counts as resting. */
export const TILT_SLOP = 8;

/** A finger that rested this long before moving is holding the card. */
export const TILT_HOLD_MS = 150;

export type TouchTiltIntent = 'undecided' | 'tilt' | 'scroll';

/** What a touch means, from its travel and age. Final once decided. */
export function touchTiltIntent(dx: number, dy: number, elapsedMs: number): TouchTiltIntent {
  if (elapsedMs >= TILT_HOLD_MS) return 'tilt';
  if (Math.hypot(dx, dy) < TILT_SLOP) return 'undecided';
  return Math.abs(dx) > Math.abs(dy) ? 'tilt' : 'scroll';
}
