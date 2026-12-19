'use client';

import { useEffect, useRef, useState } from 'react';

import { getOwnedTitles } from '@/lib/api-client';

const CHUNK = 100;

/**
 * Which of the shown article titles the signed-in player owns. Asks only
 * for titles it has not checked yet, so "Show more" costs one small request
 * per page. The badge is a hint: a failed lookup leaves cards unmarked.
 */
export function useOwnedTitles(titles: readonly string[], enabled: boolean): ReadonlySet<string> {
  const [owned, setOwned] = useState<ReadonlySet<string>>(() => new Set());
  const checked = useRef(new Set<string>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const pending = [...new Set(titles)].filter((title) => !checked.current.has(title));
    if (pending.length === 0) return;
    for (const title of pending) checked.current.add(title);
    // No per-run cancel: the next page's titles re-run this effect while
    // the previous lookup is still in flight, and its answer still counts.
    for (let start = 0; start < pending.length; start += CHUNK) {
      const chunk = pending.slice(start, start + CHUNK);
      void getOwnedTitles(chunk)
        .then(({ owned: found }) => {
          if (!mounted.current || found.length === 0) return;
          setOwned((previous) => new Set([...previous, ...found]));
        })
        .catch(() => {
          // Let a later render retry these titles.
          for (const title of chunk) checked.current.delete(title);
        });
    }
  }, [titles, enabled]);

  return owned;
}
