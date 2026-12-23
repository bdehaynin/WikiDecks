/**
 * lib/packs3d/tear-gesture.ts
 * ---------------------------------------------------------------------------
 * The swipe that rips a pack open, as plain numbers: where it may start, how
 * far the cut has got for a finger (or a held mouse) at a given x, and whether
 * letting go finishes the rip or closes the pack again.
 */

/** Top fraction of the pack's height where a swipe tears. The seal is at about 0.1. */
export const TEAR_BAND = 0.3;
/** Pixels a pointer moves sideways before it is a swipe and no longer a tap. */
export const SWIPE_SLOP_PX = 8;
/** Progress from which the pack counts as being torn: the rip sound starts here. */
export const TEAR_STARTED = 0.12;
/** Let go past this and the rip finishes on its own. */
const FINISH_PROGRESS = 0.4;
/** A quick flick finishes earlier, at this speed in pack widths per second. */
const FLICK_SPEED = 1.2;
const FLICK_PROGRESS = 0.15;
/** A swipe that starts near the far edge still has to cross this share of the pack. */
const MIN_TRAVEL = 0.45;
/** The cut is through slightly before the pointer reaches the edge of the pack. */
const TRAVEL_TO_EDGE = 0.9;

export interface PackBox {
  left: number;
  width: number;
}

export function swipeDirection(startX: number, x: number): 1 | -1 | null {
  const dx = x - startX;
  if (Math.abs(dx) < SWIPE_SLOP_PX) return null;
  return dx > 0 ? 1 : -1;
}

/**
 * How far the cut has got, 0..1. The distance to cover is what lies between the
 * start of the swipe and the far edge, so the cut ends where the pack does
 * wherever the player began.
 */
export function swipeProgress(startX: number, x: number, dir: 1 | -1, pack: PackBox): number {
  if (pack.width <= 0) return 0;
  const farEdge = dir === 1 ? pack.left + pack.width : pack.left;
  const room = (farEdge - startX) * dir * TRAVEL_TO_EDGE;
  const travel = Math.min(pack.width, Math.max(pack.width * MIN_TRAVEL, room));
  return Math.min(1, Math.max(0, ((x - startX) * dir) / travel));
}

/** Whether a swipe let go at `progress` finishes the rip. `speed` is in pack widths per second. */
export function finishesTear(progress: number, speed: number): boolean {
  return progress >= FINISH_PROGRESS || (progress >= FLICK_PROGRESS && speed >= FLICK_SPEED);
}
