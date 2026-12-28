'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { errorMessage } from '@/lib/api-client';
import { useVisiblePolling } from '@/lib/use-visible-polling';

export type Loadable<T> =
  | { status: 'loading' }
  | { status: 'ok'; data: T }
  | { status: 'error'; error: string; retry: () => void };

/** A board on screen is read again this often, and on return to a page left open. */
const REFRESH_MS = 5 * 60_000;
/** Going back and forth between tabs does not read a board newer than this again. */
const FRESH_MS = 60_000;

/**
 * Load a board the first time it is shown, then keep it up to date while it is on screen: a page
 * left open past midnight must not show last week. A failure can be tried again.
 */
export function useBoard<T>(load: () => Promise<T>, fallbackError: string, active: boolean) {
  const [state, setState] = useState<Loadable<T> | null>(null);
  const started = useRef(false);
  const readAt = useRef(0);
  const run = useCallback(() => {
    setState({ status: 'loading' });
    void load()
      .then((data) => {
        readAt.current = Date.now();
        setState({ status: 'ok', data });
      })
      .catch((cause: unknown) =>
        setState({ status: 'error', error: errorMessage(cause, fallbackError), retry: run }),
      );
  }, [load, fallbackError]);
  useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    run();
  }, [active, run]);
  // The old board stays on screen while the new one loads, and when it cannot.
  const refresh = useCallback(async () => {
    if (readAt.current === 0 || Date.now() - readAt.current < FRESH_MS) return;
    const data = await load();
    readAt.current = Date.now();
    setState({ status: 'ok', data });
  }, [load]);
  useVisiblePolling(refresh, REFRESH_MS, active);
  return state;
}
