/**
 * lib/settings.ts
 * ---------------------------------------------------------------------------
 * Player preferences mirrored in localStorage: pack sounds, artwork blur,
 * streaming mode and seasonal decorations.
 *
 * Sound is account-backed for signed-in users; localStorage keeps the
 * immediate UI/audio state and signed-out default. The parse helpers degrade
 * unknown values to defaults, and hooks read after mount to avoid hydration
 * mismatches.
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { SEASONAL_THEME_KEY } from './seasons';

export const SOUND_KEY = 'wikidecks:sound';
export const SOUND_CHANGED_EVENT = 'wikidecks:sound-changed';
export const ARTWORK_BLUR_KEY = 'wikidecks:artwork-blur';
export const BLOCKED_WORDS_KEY = 'wikidecks:blocked-words';
export const STREAMING_KEY = 'wikidecks:streaming';
const STREAMING_CHANGED_EVENT = 'wikidecks:streaming-changed';
const CONTENT_CHANGED_EVENT = 'wikidecks:content-changed';
let soundPreferenceVersion = 0;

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

/** Current device mirror, used to seed accounts that predate cloud sync. */
export function getDeviceSoundPreference(): boolean {
  return parseSoundPreference(readKey(SOUND_KEY));
}

/** Lets account sync avoid applying stale server data after a local toggle. */
export function getSoundPreferenceVersion(): number {
  return soundPreferenceVersion;
}

/** Pack-opening sound effects, on by default. */
export function useSoundEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    const sync = () => setEnabled(getDeviceSoundPreference());
    const onStorage = (event: StorageEvent) => {
      if (event.key === SOUND_KEY || event.key === null) {
        soundPreferenceVersion += 1;
        sync();
      }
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
    soundPreferenceVersion += 1;
    setEnabled(next);
    writeKey(SOUND_KEY, next ? 'on' : 'off');
    window.dispatchEvent(new Event(SOUND_CHANGED_EVENT));
  }, []);
  return [enabled, set];
}

function subscribeStreaming(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener(STREAMING_CHANGED_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(STREAMING_CHANGED_EVENT, onChange);
  };
}

/**
 * Streaming mode, off by default and kept on this device: it hides what viewers should not read
 * (email, maximum bids, first lines of messages). On while the page starts up, so that nothing
 * private shows even for a moment.
 */
export function useStreamingMode(): [boolean, (next: boolean) => void] {
  const on = useSyncExternalStore(
    subscribeStreaming,
    () => readKey(STREAMING_KEY) === 'on',
    () => true,
  );
  const set = useCallback((next: boolean) => {
    writeKey(STREAMING_KEY, next ? 'on' : 'off');
    window.dispatchEvent(new Event(STREAMING_CHANGED_EVENT));
  }, []);
  return [on, set];
}

/** Blur card artwork (photosensitivity / moderation comfort). On by default. */
export function useArtworkBlur(): [boolean, (next: boolean) => void] {
  const [blur, setBlurState] = useState(true);
  useEffect(() => {
    const sync = () => setBlurState(parseArtworkBlur(readKey(ARTWORK_BLUR_KEY)));
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === ARTWORK_BLUR_KEY || event.key === null) sync();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(CONTENT_CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(CONTENT_CHANGED_EVENT, sync);
    };
  }, []);
  const setBlur = useCallback((next: boolean) => {
    setBlurState(next);
    writeKey(ARTWORK_BLUR_KEY, next ? 'on' : 'off');
    window.dispatchEvent(new Event(CONTENT_CHANGED_EVENT));
  }, []);
  return [blur, setBlur];
}

function readWords(): string[] {
  try {
    const value: unknown = JSON.parse(readKey(BLOCKED_WORDS_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function useBlockedWords(): [string[], (words: string[]) => void] {
  const [words, setWords] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setWords(readWords());
    sync();
    window.addEventListener('storage', sync);
    window.addEventListener(CONTENT_CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(CONTENT_CHANGED_EVENT, sync);
    };
  }, []);
  const set = useCallback((next: string[]) => {
    writeKey(BLOCKED_WORDS_KEY, JSON.stringify(next));
    setWords(next);
    window.dispatchEvent(new Event(CONTENT_CHANGED_EVENT));
  }, []);
  return [words, set];
}

const SEASONAL_THEME_CHANGED_EVENT = 'wikidecks:seasonal-theme-changed';

/** Stored seasonal-decorations preference: only an explicit 'off' disables. */
export function parseSeasonalTheme(raw: string | null | undefined): boolean {
  return raw !== 'off';
}

/**
 * Seasonal decorations (holiday snow and lights), on by default while a
 * season runs. Device-only: it is a look, like dark mode, not an account
 * setting.
 */
export function useSeasonalThemeEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    const sync = () => setEnabled(parseSeasonalTheme(readKey(SEASONAL_THEME_KEY)));
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === SEASONAL_THEME_KEY || event.key === null) sync();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(SEASONAL_THEME_CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(SEASONAL_THEME_CHANGED_EVENT, sync);
    };
  }, []);
  const set = useCallback((next: boolean) => {
    setEnabled(next);
    writeKey(SEASONAL_THEME_KEY, next ? 'on' : 'off');
    window.dispatchEvent(new Event(SEASONAL_THEME_CHANGED_EVENT));
  }, []);
  return [enabled, set];
}
