/**
 * The shine on a card repaints on every frame, even far below the screen: a page of 60 cards halved
 * the frame rate of a slow phone. Marks an element that is off screen with `data-offscreen`, which
 * pauses its shine (see `globals.css`). Returns the cleanup.
 */
let observer: IntersectionObserver | null = null;

export function pauseOffscreen(element: HTMLElement | null): (() => void) | undefined {
  if (!element || typeof IntersectionObserver === 'undefined') return undefined;
  // One observer for every card on the page.
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries)
      entry.target.toggleAttribute('data-offscreen', !entry.isIntersecting);
  });
  observer.observe(element);
  return () => observer?.unobserve(element);
}
