import { startTransition, useEffect, useState } from 'react';

/** Covers the first screen with cards, down to the edge of a tall monitor. */
const FIRST_ON_A_PHONE = 12;
const FIRST_ON_A_WIDE_SCREEN = 24;

/**
 * A long list as it should be drawn now: its first screenful when it arrives, the rest right after.
 * Sixty cards drawn in one go kept a slow phone on its loading outline for a second more.
 * A list that is there from the start (Back) is drawn whole, so the page can return to where it
 * was scrolled: pass false for one that starts at the top all the same.
 */
export function useFirstFew<T>(
  list: readonly T[],
  wholeAtOnce: boolean = list.length > 0,
): readonly T[] {
  const [whole, setWhole] = useState(wholeAtOnce);
  const arrived = list.length > 0;
  useEffect(() => {
    if (!arrived || whole) return;
    // After the first ones are on screen: effects can run before that.
    let timer: ReturnType<typeof setTimeout>;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => startTransition(() => setWhole(true)));
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [arrived, whole]);
  if (whole || !arrived) return list;
  return list.slice(0, window.innerWidth < 640 ? FIRST_ON_A_PHONE : FIRST_ON_A_WIDE_SCREEN);
}
