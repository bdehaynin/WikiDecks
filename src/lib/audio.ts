/**
 * lib/audio.ts
 * ---------------------------------------------------------------------------
 * Pack-opening sound effects and ambient music.
 *
 * Thin wrapper over HTML5 `Audio`: one-shots for the pack tear, card flips
 * and the legendary sting, plus a looping ambient track for the opening
 * sequence. Everything degrades silently - missing files, blocked autoplay
 * and server prerenders resolve `false` instead of throwing, so audio can
 * never break an opening.
 *
 * Mute state is the settings toggle (`wikidecks:sound`, on by default):
 * this module reads it fresh on every trigger, so flipping the switch in
 * settings (or another tab) takes effect immediately with no subscription.
 * BGM additionally stops the moment a trigger observes the muted state.
 *
 * Original synthesized WAV assets live under `public/audio/`.
 */

import { parseSoundPreference, SOUND_KEY, SOUND_CHANGED_EVENT } from './settings';
const activeSounds = new Set<HTMLAudioElement>();
let listenersAttached = false;
function attachMuteListener() {
  if (listenersAttached || typeof window === 'undefined') return;
  const sync = () => {
    if (!isSoundEnabled()) stopAllSounds();
  };
  window.addEventListener(SOUND_CHANGED_EVENT, sync);
  window.addEventListener('storage', sync);
  listenersAttached = true;
}
export function stopAllSounds(): void {
  for (const element of activeSounds) {
    try {
      element.pause();
    } catch {}
  }
  activeSounds.clear();
  stopBackgroundMusic();
}

/** Pack-only audio served from `public/audio/`; no navigation/button sounds. */
export const AUDIO_PATHS = {
  /** Ambient loop behind the opening sequence. */
  bgm: '/audio/bgm-ambient.wav',
  /** Foil tear when the booster opens. */
  packOpen: '/audio/pack-open.wav',
  /** Standard card flip. */
  cardFlip: '/audio/card-flip.wav',
  /** Dramatic sting for Legendary reveals. */
  legendaryReveal: '/audio/legendary-reveal.wav',
} as const;

export type SoundName = keyof typeof AUDIO_PATHS;

/** True unless the player muted sounds in settings. SSR-safe. */
export function isSoundEnabled(): boolean {
  try {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return true;
    return parseSoundPreference(window.localStorage.getItem(SOUND_KEY));
  } catch {
    return true;
  }
}

function audioElement(src: string, options?: { loop?: boolean; volume?: number }) {
  try {
    if (typeof window === 'undefined' || typeof window.Audio === 'undefined') return null;
    const element = new window.Audio(src);
    if (options?.loop) element.loop = true;
    if (options?.volume !== undefined) {
      element.volume = Math.min(1, Math.max(0, options.volume));
    }
    return element;
  } catch {
    return null;
  }
}

/**
 * Play one named sound. Resolves `false` when muted, unavailable or
 * blocked - never throws, so callers need no guards.
 */
export async function playSound(name: SoundName, volume = 1): Promise<boolean> {
  attachMuteListener();
  if (!isSoundEnabled()) {
    stopBackgroundMusic();
    return false;
  }
  const element = audioElement(AUDIO_PATHS[name], { volume });
  if (!element) return false;
  activeSounds.add(element);
  element.addEventListener?.('ended', () => activeSounds.delete(element), { once: true });
  try {
    await element.play();
    if (!isSoundEnabled()) {
      element.pause();
      activeSounds.delete(element);
      return false;
    }
    return true;
  } catch {
    activeSounds.delete(element);
    // Missing file or blocked autoplay: stay silent, keep the opening going.
    return false;
  }
}

/** Foil tear when the booster opens. */
export function playPackOpen(): Promise<boolean> {
  return playSound('packOpen', 0.5);
}

/** Standard card flip. */
export function playCardFlip(): Promise<boolean> {
  return playSound('cardFlip', 0.35);
}

/** Dramatic sting for Legendary reveals. */
export function playLegendaryReveal(): Promise<boolean> {
  return playSound('legendaryReveal', 0.45);
}

let bgm: HTMLAudioElement | null = null;

/**
 * Start the ambient loop (idempotent while playing). Returns `false` when
 * muted or unavailable. Mount the call after a user gesture - browsers
 * block autoplay otherwise, which degrades to `false` here.
 */
export function startBackgroundMusic(volume = 0.35): boolean {
  attachMuteListener();
  if (!isSoundEnabled()) {
    stopBackgroundMusic();
    return false;
  }
  try {
    if (bgm) {
      if (bgm.paused) void bgm.play().catch(() => {});
      return true;
    }
    const element = audioElement(AUDIO_PATHS.bgm, { loop: true, volume });
    if (!element) return false;
    bgm = element;
    void element.play().catch(() => {
      bgm = null;
    });
    return true;
  } catch {
    return false;
  }
}

/** Stop the ambient loop, if any. */
export function stopBackgroundMusic(): void {
  try {
    bgm?.pause();
  } catch {
    // Already gone - nothing to stop.
  }
  bgm = null;
}
