/** The longest a busy page puts off work it will need soon. */
const LONGEST_WAIT_MS = 2_500;
/** Safari cannot tell when it is idle: a moment after the page has loaded has to do. */
const WITHOUT_IDLE_MS = 300;

/** Resolves once the page has loaded and the browser has nothing more urgent to do. */
export function whenPageIsIdle(): Promise<void> {
  return new Promise((resolve) => {
    const wait = () => {
      if (typeof window.requestIdleCallback === 'function')
        window.requestIdleCallback(() => resolve(), { timeout: LONGEST_WAIT_MS });
      else setTimeout(resolve, WITHOUT_IDLE_MS);
    };
    if (document.readyState === 'complete') wait();
    else window.addEventListener('load', wait, { once: true });
  });
}
