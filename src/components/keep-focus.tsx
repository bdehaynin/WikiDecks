'use client';

import { useEffect } from 'react';

/**
 * A button that turns itself off while it saves loses the keyboard focus, and
 * the next press of Space scrolls the page instead. This gives the focus back
 * once the same button works again, unless the player moved on meanwhile.
 */
export function KeepFocus() {
  useEffect(() => {
    let watch: MutationObserver | null = null;
    const onFocus = (event: FocusEvent) => {
      watch?.disconnect();
      const button = event.target;
      if (!(button instanceof HTMLButtonElement)) return;
      watch = new MutationObserver(() => {
        const free = !document.activeElement || document.activeElement === document.body;
        if (!button.disabled && button.isConnected && free) button.focus({ preventScroll: true });
      });
      watch.observe(button, { attributes: true, attributeFilter: ['disabled'] });
    };
    document.addEventListener('focusin', onFocus);
    return () => {
      document.removeEventListener('focusin', onFocus);
      watch?.disconnect();
    };
  }, []);
  return null;
}
