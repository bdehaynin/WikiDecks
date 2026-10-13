'use client';

import { useEffect } from 'react';

/** Poll only a visible, online page; wait for each read before scheduling another. */
export function useVisiblePolling(task: () => Promise<void>, intervalMs: number, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let running = false;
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
        if (visible()) timer = setTimeout(() => void tick(), intervalMs);
      }
    };
    const sync = () => {
      clear();
      if (visible()) void tick();
    };
    void tick();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      disposed = true;
      clear();
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, [task, intervalMs, enabled]);
}
