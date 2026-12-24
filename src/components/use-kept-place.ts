'use client';

/**
 * components/use-kept-place.ts
 * ---------------------------------------------------------------------------
 * A long list comes back as it was left: same filters, same rows, same
 * scroll position, when the player returns to it with Back.
 *
 * The list is remembered under a mark on its history entry, so only a return
 * to that very entry brings it back. A fresh link to the page starts at the
 * top. Kept in memory only: a reload starts from the address.
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react';

const MARK = 'wdPlace';
/** Lists remembered at once; the oldest is dropped first. */
const LIMIT = 6;

const places = new Map<string, { state: unknown; scroll: number }>();
let counter = 0;

function markOf(): string | null {
  const state: unknown = window.history.state;
  if (typeof state !== 'object' || state === null) return null;
  const mark = (state as Record<string, unknown>)[MARK];
  return typeof mark === 'string' ? mark : null;
}

function find(name: string) {
  // Empty on the server and on a first load, so both render the same page.
  if (places.size === 0) return null;
  const mark = markOf();
  return (mark && places.get(`${name}:${mark}`)) || null;
}

/** The mark of this history entry, given now if it has none. */
function ensureMark(): string {
  const had = markOf();
  if (had) return had;
  const mark = `${Date.now().toString(36)}-${(counter += 1)}`;
  // The browser's own method: the router's wrapper would render the page again.
  History.prototype.replaceState.call(
    window.history,
    { ...(window.history.state as object | null), [MARK]: mark },
    '',
  );
  return mark;
}

/** What the list held when it was left, and a way to say what it holds now. */
export function useKeptPlace<S>(name: string): { kept: S | null; keep: (state: S) => void } {
  const [found] = useState(() => find(name));
  const latest = useRef<S | null>(null);

  // Layout effect: its cleanup runs before the next page moves the scroll.
  useLayoutEffect(() => {
    const mark = ensureMark();
    const key = `${name}:${mark}`;

    let scroll = found?.scroll ?? window.scrollY;
    const onScroll = () => {
      scroll = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    let frame = 0;
    if (found) {
      const target = found.scroll;
      window.scrollTo(0, target);
      // The browser applies its own remembered position on the next frame.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => window.scrollTo(0, target));
      });
    }

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      if (latest.current === null) return;
      places.delete(key);
      places.set(key, { state: latest.current, scroll });
      const oldest = places.keys().next();
      if (places.size > LIMIT && !oldest.done) places.delete(oldest.value);
    };
  }, [name, found]);

  const keep = useCallback((state: S) => {
    latest.current = state;
  }, []);

  return { kept: (found?.state as S | undefined) ?? null, keep };
}

/** Where each page was left, for the pages that keep nothing else. */
const scrolls = new Map<string, number>();
const SCROLLS_LIMIT = 50;
/** How long a page may take to fill before its old position is given up. */
const FILL_MS = 5_000;
const TAKES_OVER = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Back also returns to the same spot on a page that loads its content after it
 * opens. The browser tries at once, while the page is still short, and stops
 * near the top. This follows the page as it fills, until the player scrolls.
 */
export function useBackScroll(pathname: string | null) {
  useLayoutEffect(() => {
    const mark = ensureMark();
    const target = scrolls.get(mark) ?? 0;
    let scroll = target || window.scrollY;
    let settling = target > 0;
    let frame = 0;
    const onScroll = () => {
      if (!settling) scroll = window.scrollY;
    };
    const stop = () => {
      settling = false;
      cancelAnimationFrame(frame);
    };
    if (settling) {
      const end = performance.now() + FILL_MS;
      let tallest = 0;
      const follow = () => {
        const most = document.documentElement.scrollHeight - window.innerHeight;
        if (most > tallest && window.scrollY < target) window.scrollTo(0, Math.min(target, most));
        tallest = Math.max(tallest, most);
        if (most >= target || performance.now() > end) settling = false;
        else frame = requestAnimationFrame(follow);
      };
      // The browser and the router apply their own position first.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(follow);
      });
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    for (const name of TAKES_OVER) window.addEventListener(name, stop, { passive: true });
    return () => {
      stop();
      window.removeEventListener('scroll', onScroll);
      for (const name of TAKES_OVER) window.removeEventListener(name, stop);
      scrolls.delete(mark);
      scrolls.set(mark, scroll);
      const oldest = scrolls.keys().next();
      if (scrolls.size > SCROLLS_LIMIT && !oldest.done) scrolls.delete(oldest.value);
    };
  }, [pathname]);
}
