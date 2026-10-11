/**
 * lib/use-debounced-value.ts
 * ---------------------------------------------------------------------------
 * Debounce a fast-changing string (search boxes): the returned value trails
 * the input by `delayMs` of quiet, trimmed, so queries fire once per pause
 * instead of per keystroke.
 */

'use client';

import { useEffect, useState } from 'react';

export function useDebouncedValue(value: string, delayMs = 300): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
