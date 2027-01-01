import { useEffect, useRef, type RefObject } from 'react';

import { useBackToClose } from './use-back-to-close';

/** The last modal dialog in the page is the one on top. */
function isTopDialog(panel: HTMLElement | null): boolean {
  const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  return open.length === 0 || open[open.length - 1] === panel;
}

/**
 * What every modal window owes a player: Back closes it, focus moves in, Tab stays in,
 * Escape closes it (only the top one), the page behind does not scroll, and
 * focus returns to where it was.
 *
 * `panel` is the element with `role="dialog"` and `aria-modal="true"`.
 */
export function useDialogControls(panel: RefObject<HTMLElement | null>, onClose: () => void) {
  useBackToClose(true, onClose);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () =>
      Array.from(
        panel.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]',
        ) ?? [],
      );
    // A field that took the focus by itself (autoFocus) keeps it.
    if (!panel.current?.contains(document.activeElement))
      (focusable()[0] ?? panel.current)?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (!isTopDialog(panel.current)) return;
      if (event.key === 'Escape') {
        // An open list closes itself first.
        const field = document.activeElement;
        if (field?.matches('[aria-haspopup][aria-expanded="true"], input[aria-expanded="true"]'))
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close.current();
      } else if (event.key === 'Tab') {
        const elements = focusable();
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (!first || !last) {
          event.preventDefault();
          panel.current?.focus();
          return;
        }
        if (
          event.shiftKey &&
          (document.activeElement === first || !panel.current?.contains(document.activeElement))
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last || !panel.current?.contains(document.activeElement))
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown, true);
    return () => {
      document.removeEventListener('keydown', keydown, true);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [panel]);
}
