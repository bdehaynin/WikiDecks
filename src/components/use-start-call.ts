'use client';

import { useEffect, useRef } from 'react';

import { playBattleSound } from '@/lib/audio';

const ASK_MS = 3000;
const CALL = 'Your game has started!';

/**
 * Calls back a player who waits in another tab, chatting for instance: pages out of sight stop
 * asking for news, and the first questions would go by without them. While `waiting` and hidden,
 * keeps asking with `load`; once the game has `started`, a sound and the tab's title say so.
 */
export function useStartCall(
  waiting: boolean,
  started: boolean,
  load: () => Promise<void>,
  limitMs: number,
): void {
  const waited = useRef(false);
  useEffect(() => {
    if (!waiting) return;
    waited.current = true;
    let hiddenAt = Date.now();
    const timer = setInterval(() => {
      if (!document.hidden) hiddenAt = Date.now();
      else if (Date.now() - hiddenAt < limitMs) void load();
    }, ASK_MS);
    return () => clearInterval(timer);
  }, [waiting, load, limitMs]);

  useEffect(() => {
    if (!started || !waited.current) return;
    waited.current = false;
    if (!document.hidden) return;
    void playBattleSound('battleRight');
    const title = document.title;
    document.title = CALL;
    const restore = () => {
      if (document.title === CALL) document.title = title;
      document.removeEventListener('visibilitychange', restore);
    };
    document.addEventListener('visibilitychange', restore);
    return restore;
  }, [started]);
}
