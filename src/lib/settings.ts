/**
 * lib/settings.ts
 * ---------------------------------------------------------------------------
 * Device-local player preferences: pack sounds and artwork blur.
 *
 * `localStorage`-backed like the theme preference - these never leave the
 * device and need no account, so no route or migration backs them. The parse
 * helpers degrade unknown values to defaults (never throw), and the hooks
 * read after mount so server prerenders never mismatch hydration.
 */

import { useCallback, useEffect, useState } from 'react';

export const SOUND_KEY = 'wikidecks:sound';
const SOUND_CHANGED_EVENT = 'wikidecks:sound-changed';
export const ARTWORK_BLUR_KEY = 'wikidecks:artwork-blur';

/** Stored sound preference: 'on' or 'off'. Anything else means on. */
export function parseSoundPreference(raw: string | null | undefined): boolean {
  return raw !== 'off';
}

/** Stored blur preference: only an explicit 'off' disables. On by default. */
export function parseArtworkBlur(raw: string | null | undefined): boolean {
  return raw !== 'off';
}

function readKey(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private-mode quota errors must not break settings.
  }
}

/** Pack-opening sound effects, on by default. */
export function useSoundEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    const sync = () => setEnabled(parseSoundPreference(readKey(SOUND_KEY)));
    const onStorage = (event: StorageEvent) => {
      if (event.key === SOUND_KEY || event.key === null) sync();
    };
    sync();
    window.addEventListener('storage', onStorage);
    window.addEventListener(SOUND_CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(SOUND_CHANGED_EVENT, sync);
    };
  }, []);
  const set = useCallback((next: boolean) => {
    setEnabled(next);
    writeKey(SOUND_KEY, next ? 'on' : 'off');
    window.dispatchEvent(new Event(SOUND_CHANGED_EVENT));
  }, []);
  return [enabled, set];
}

/** Blur card artwork (photosensitivity / moderation comfort). On by default. */
export function useArtworkBlur(): [boolean, (next: boolean) => void] {
  const [blur, setBlurState] = useState(true);
  useEffect(() => {
    setBlurState(parseArtworkBlur(readKey(ARTWORK_BLUR_KEY)));
    const onStorage = (event: StorageEvent) => {
      if (event.key === ARTWORK_BLUR_KEY) setBlurState(parseArtworkBlur(event.newValue));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const setBlur = useCallback((next: boolean) => {
    setBlurState(next);
    writeKey(ARTWORK_BLUR_KEY, next ? 'on' : 'off');
  }, []);
  return [blur, setBlur];
}
