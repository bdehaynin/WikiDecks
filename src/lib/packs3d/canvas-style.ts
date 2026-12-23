/**
 * lib/packs3d/canvas-style.ts
 * ---------------------------------------------------------------------------
 * The canvas box around a 3D pack. Kept apart from `engine.ts` so a page can
 * lay the pack out before three.js has loaded.
 */

/** How far the canvas reaches past the pack, as fractions of its size, for the torn strip and sparks. */
export const CANVAS_PAD_X = 0.7;
export const CANVAS_PAD_TOP = 0.85;
export const CANVAS_PAD_BOTTOM = 0.35;

/** Inline style that oversizes and crops the canvas around the pack silhouette. */
export const packCanvasStyle: Record<string, string> = {
  position: 'absolute',
  pointerEvents: 'none',
  display: 'block',
  left: `${-(100 * CANVAS_PAD_X)}%`,
  width: `${(1 + 2 * CANVAS_PAD_X) * 100}%`,
  top: `${-(100 * CANVAS_PAD_TOP)}%`,
  height: `${(1 + CANVAS_PAD_TOP + CANVAS_PAD_BOTTOM) * 100}%`,
};
