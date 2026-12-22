/**
 * lib/touch-menu.ts
 * ---------------------------------------------------------------------------
 * Keeps the browser's picture menu (save, share, search image) from opening
 * when a player holds a finger on a card. A mouse right-click still works.
 *
 * iOS Safari never fires `contextmenu` on a long press, so the element also
 * needs the `no-touch-menu` class (globals.css).
 */

export function blockTouchMenu(event: { nativeEvent: Event; preventDefault: () => void }): void {
  const { pointerType } = event.nativeEvent as Partial<PointerEvent>;
  // Browsers that send a plain MouseEvent here do not say what opened the
  // menu, so fall back to whether the device is mainly used by touch.
  const byTouch = pointerType
    ? pointerType !== 'mouse'
    : (window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ?? false);
  if (byTouch) event.preventDefault();
}
