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

/** Tilt (degrees) at the edges and corners of the card, for a finger or a mouse. */
export const MAX_TILT = 8;

/**
 * Tilt for a pointer at (x, y), each from -1 to 1 with 0 at the card's centre.
 *
 * The distance from the centre is capped at 1 so a corner tilts no more than an
 * edge, and the tilt grows more slowly near the edge.
 */
export function tiltAngles(x: number, y: number): { rotateX: number; rotateY: number } {
  const distance = Math.hypot(x, y);
  const reach = Math.min(1, distance);
  const strength = distance ? (MAX_TILT * reach * (1.25 - 0.25 * reach * reach)) / distance : 0;
  return { rotateX: -y * strength, rotateY: x * strength };
}
