'use client';

import { useEffect, useRef } from 'react';

import { PLAYER_BACK_EVENT, playerIsAway, watchPlayer } from '@/lib/player-away';

/** Without a touch or a key for this long, nobody is waiting for the next second's news. */
const IDLE_AFTER_MS = 3 * 60_000;
/** How often a page left open keeps asking: every read wakes the database. */
const IDLE_INTERVAL_MS = 30_000;
const idlePace = (intervalMs: number) =>
  intervalMs < IDLE_INTERVAL_MS ? IDLE_INTERVAL_MS : intervalMs * 3;
/** Back on the page this soon after a read, what it shows is still new: no need to ask again. */
const STILL_NEW_MS = 10_000;
const INPUT_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;

/**
 * Poll only a visible, online page; wait for each read before scheduling another.
 * A page left open slows down, and catches up on the next touch.
 * One nobody has touched for a long while stops asking until the player is back.
 * A new interval alone does not ask again: it only moves the next read.
 * Nor does a glance at another tab or app right after a read.
 * `idleAfterMs`: how long without a touch before it slows, for pages that are
 * watched rather than used.
 */
export function useVisiblePolling(
  task: () => Promise<void>,
  intervalMs: number,
  enabled = true,
  idleAfterMs = IDLE_AFTER_MS,
) {
  const last = useRef<{ task: () => Promise<void>; at: number } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    watchPlayer();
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
      last.current = { task, at: Date.now() };
      try {
        await task();
      } catch {
        last.current = null;
        /* The next visible tick retries; callers own error UI. */
      } finally {
        running = false;
        // Nobody there: `PLAYER_BACK_EVENT` starts it again.
        if (visible() && !playerIsAway())
          timer = setTimeout(() => void tick(), idle() ? idlePace(intervalMs) : intervalMs);
      }
    };
    const sync = () => {
      clear();
      lastInput = Date.now();
      if (visible()) void tick();
    };
    /** Back to the normal pace: reads now, unless the last read is newer than `freshMs`. */
    const resume = (freshMs: number) => {
      const age = last.current?.task === task ? Date.now() - last.current.at : Infinity;
      if (!visible() || running || age >= freshMs) return sync();
      clear();
      lastInput = Date.now();
      timer = setTimeout(() => void tick(), intervalMs - age);
    };
    const onVisibility = () => resume(Math.min(intervalMs, STILL_NEW_MS));
    const onInput = () => {
      if (idle()) resume(intervalMs);
      else lastInput = Date.now();
    };
    // A slow page falls further behind when idle, so the mouse alone brings it up to date.
    const onMove = () => {
      if (intervalMs >= IDLE_INTERVAL_MS) onInput();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    const since = last.current?.task === task ? Date.now() - last.current.at : Infinity;
    if (since < intervalMs && visible()) timer = setTimeout(() => void tick(), intervalMs - since);
    else void tick();
    for (const name of INPUT_EVENTS) window.addEventListener(name, onInput, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(PLAYER_BACK_EVENT, sync);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      disposed = true;
      clear();
      for (const name of INPUT_EVENTS) window.removeEventListener(name, onInput);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(PLAYER_BACK_EVENT, sync);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, [task, intervalMs, enabled, idleAfterMs]);
}
