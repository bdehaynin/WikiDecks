import { useEffect, type RefObject } from 'react';

/**
 * Keeps the newest message in view when the message list itself changes size: the phone is
 * turned, or its keyboard takes half the screen. `messages` is only there to look for the list
 * again once it is on the page.
 */
export function useStayAtEnd(
  log: RefObject<HTMLElement | null>,
  atEnd: RefObject<boolean>,
  messages: readonly unknown[],
) {
  useEffect(() => {
    const element = log.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [log, atEnd, messages]);
}
