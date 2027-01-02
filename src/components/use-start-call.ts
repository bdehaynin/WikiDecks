'use client';

import { useEffect, useRef } from 'react';

import { playBattleSound } from '@/lib/audio';

const ASK_MS = 3000;
const GAME_STARTED = 'Your game has started!';

/**
 * Calls back a player who waits in another tab, chatting for instance: pages out of sight stop
 * asking for news, and the first questions would go by without them. While `waiting` and hidden,
 * keeps asking with `load`; once the game has `started`, a sound and the tab's title say so.
 * A duel uses it too, while the rival plays: `call` is then what the title says.
 */
export function useStartCall(
  waiting: boolean,
  started: boolean,
  load: () => Promise<void>,
  limitMs: number,
  { call = GAME_STARTED, askMs = ASK_MS }: { call?: string; askMs?: number } = {},
): void {
  const waited = useRef(false);
  useEffect(() => {
    if (!waiting) return;
    waited.current = true;
    let hiddenAt = Date.now();
    const timer = setInterval(() => {
      if (!document.hidden) hiddenAt = Date.now();
      else if (Date.now() - hiddenAt < limitMs) void load();
    }, askMs);
    return () => clearInterval(timer);
  }, [waiting, load, limitMs, askMs]);

  useEffect(() => {
    if (!started || !waited.current) return;
    waited.current = false;
    if (!document.hidden) return;
    void playBattleSound('battleRight');
    const title = document.title;
    document.title = call;
    const restore = () => {
      if (document.title === call) document.title = title;
      document.removeEventListener('visibilitychange', restore);
    };
    document.addEventListener('visibilitychange', restore);
    return restore;
  }, [started, call]);
}
