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

/** What the list held when it was left, and a way to say what it holds now. */
export function useKeptPlace<S>(name: string): { kept: S | null; keep: (state: S) => void } {
  const [found] = useState(() => find(name));
  const latest = useRef<S | null>(null);

  // Layout effect: its cleanup runs before the next page moves the scroll.
  useLayoutEffect(() => {
    let mark = markOf();
    if (!mark) {
      mark = `${Date.now().toString(36)}-${(counter += 1)}`;
      // The browser's own method: the router's wrapper would render the page again.
      History.prototype.replaceState.call(
        window.history,
        { ...(window.history.state as object | null), [MARK]: mark },
        '',
      );
    }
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
