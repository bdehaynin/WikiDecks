'use client';

import { useEffect, useState, type RefObject } from 'react';

/**
 * On a slow connection a field shows seconds before the page's code runs, and
 * React does not hear what is typed in between. Once it runs, each field inside
 * `root` hands its text to `adopt` under its `name`. Returns false until then, for a button that would do nothing (or send a password in the address).
 */
export function useEarlyTyping(
  root: RefObject<HTMLElement | null>,
  adopt: Record<string, (value: string) => void>,
): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    for (const input of root.current?.querySelectorAll('input') ?? []) {
      if (input.value) adopt[input.name]?.(input.value);
    }
    setReady(true);
    // Once, when the page's code takes over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ready;
}
