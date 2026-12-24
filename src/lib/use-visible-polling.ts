'use client';

import { useEffect } from 'react';

/** Without a touch or a key for this long, nobody is waiting for the next second's news. */
const IDLE_AFTER_MS = 3 * 60_000;
/** The quickest a page left open keeps asking: every read wakes the database. */
const IDLE_INTERVAL_MS = 30_000;
const INPUT_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;

/**
 * Poll only a visible, online page; wait for each read before scheduling another.
 * A page left open slows down, and catches up on the next touch.
 * `idleAfterMs`: how long without a touch before it slows, for pages that are
 * watched rather than used.
 */
export function useVisiblePolling(
  task: () => Promise<void>,
  intervalMs: number,
  enabled = true,
  idleAfterMs = IDLE_AFTER_MS,
) {
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let running = false;
    let lastInput = Date.now();
    const idle = () => Date.now() - lastInput > idleAfterMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const visible = () =>
      !disposed && document.visibilityState !== 'hidden' && navigator.onLine !== false;
    const clear = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const tick = async () => {
      clear();
      if (!visible() || running) return;
      running = true;
      try {
        await task();
      } catch {
        /* The next visible tick retries; callers own error UI. */
      } finally {
        running = false;
        if (visible())
          timer = setTimeout(
            () => void tick(),
            idle() ? Math.max(intervalMs, IDLE_INTERVAL_MS) : intervalMs,
          );
      }
    };
    const sync = () => {
      clear();
      lastInput = Date.now();
      if (visible()) void tick();
    };
    const onInput = () => {
      const wasIdle = idle();
      lastInput = Date.now();
      if (wasIdle && intervalMs < IDLE_INTERVAL_MS) sync();
    };
    void tick();
    for (const name of INPUT_EVENTS) window.addEventListener(name, onInput, { passive: true });
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      disposed = true;
      clear();
      for (const name of INPUT_EVENTS) window.removeEventListener(name, onInput);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, [task, intervalMs, enabled, idleAfterMs]);
}
