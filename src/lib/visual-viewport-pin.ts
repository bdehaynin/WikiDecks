/**
 * Keeps a bottom bar on screen when the visual viewport (what the player sees)
 * no longer matches the layout viewport that `position: fixed` uses. That
 * happens after a pinch zoom, or when a page is wider than the phone: the
 * browser then widens the layout viewport (and makes it taller), so a
 * `bottom: 0` bar sits below the visible area until the player scrolls to the
 * very end.
 *
 * Pure geometry so it can be tested; `components/app-shell.tsx` applies it.
 */

export interface ViewportBox {
  /** Visual viewport, in CSS pixels, as `window.visualViewport` reports it. */
  visual: { width: number; height: number; offsetLeft: number; offsetTop: number; scale: number };
  /** Size of the layout viewport that fixed elements are placed in. */
  layout: { width: number; height: number };
}

export interface BottomBarPin {
  transform: string;
  width: string;
}

/**
 * The transform that puts a `fixed; left: 0; bottom: 0` bar at the bottom of
 * the visual viewport, at its normal size, or null when the two viewports
 * match and the bar needs no help. A shorter visual viewport alone (an
 * on-screen keyboard) is left alone on purpose: the bar should not ride on top
 * of the keyboard.
 */
export function bottomBarPin({ visual, layout }: ViewportBox): BottomBarPin | null {
  const zoomed = Math.abs(visual.scale - 1) > 0.01;
  const widened = layout.width - visual.width > 1;
  if (!zoomed && !widened) return null;
  const left = visual.offsetLeft;
  const top = visual.offsetTop + visual.height - layout.height;
  return {
    transform: `translate(${round(left)}px, ${round(top)}px) scale(${round(1 / visual.scale, 4)})`,
    // Scaled by 1/scale, so the bar needs `scale` times the visible width to fill it.
    width: `${round(visual.width * visual.scale)}px`,
  };
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
