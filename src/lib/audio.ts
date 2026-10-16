/**
 * lib/audio.ts
 * ---------------------------------------------------------------------------
 * Pack-opening sound effects and ambient music.
 *
 * Thin wrapper over HTML5 `Audio`: rarity-tiered one-shots for the pack
 * tear and card flips, the legendary sting, plus a looping ambient track
 * for the opening sequence. Everything degrades silently - missing files,
 * blocked autoplay and server prerenders resolve `false` instead of
 * throwing, so audio can never break an opening. A new one-shot is never
 * cut short by the next trigger - sounds play to completion independently
 * (see `activeSounds`); only `stopAllSounds()` (mute or unmount) stops
 * playback early.
 *
 * Mute state is the settings toggle (`wikidecks:sound`, on by default):
 * this module reads it fresh on every trigger, so flipping the switch in
 * settings (or another tab) takes effect immediately with no subscription.
 * BGM additionally stops the moment a trigger observes the muted state.
 *
 * Original synthesized WAV assets live under `public/audio/`.
 */

import type { RarityTier } from './scoring';
import { rarityRank } from './scoring';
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
  /** Foil tear, pack holds nothing above Uncommon. */
  packRipStandard: '/audio/pack-rip-standard.wav',
  /** Foil tear, best card is Rare or Super Rare. */
  packRipRare: '/audio/pack-rip-rare.wav',
  /** Foil tear, best card is Ultra Rare or Legendary. */
  packRipUltra: '/audio/pack-rip-ultra.wav',
  /** Flip to Common or Uncommon (PC). */
  cardFlipCommon: '/audio/card-flip-common.wav',
  /** Flip to Rare. */
  cardFlipRare: '/audio/card-flip-rare.wav',
  /** Flip to Super Rare. */
  cardFlipSuperRare: '/audio/card-flip-super-rare.wav',
  /** Flip to Ultra Rare. */
  cardFlipUltraRare: '/audio/card-flip-ultra-rare.wav',
  /** Dramatic sting for Legendary reveals. */
  legendaryReveal: '/audio/legendary-reveal.wav',
} as const;

export type SoundName = keyof typeof AUDIO_PATHS;

/**
 * Per-asset playback volume, gathered in one place so the mix is easy to
 * retune without hunting through call sites. Pack rips sit louder than
 * flips; flips climb from Common up to Ultra Rare so a bigger pull reads
 * as louder, not just longer.
 */
const VOLUMES: Record<Exclude<SoundName, 'bgm'>, number> = {
  packRipStandard: 0.5,
  packRipRare: 0.5,
  packRipUltra: 0.5,
  cardFlipCommon: 0.35,
  cardFlipRare: 0.35,
  cardFlipSuperRare: 0.5,
  cardFlipUltraRare: 0.5,
  legendaryReveal: 0.45,
};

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

/**
 * Foil tear when the booster opens, tiered by the best card it holds: a
 * bigger pull earns a bigger tear, same as the card-flip stings below.
 */
export function playPackOpen(best: RarityTier): Promise<boolean> {
  const name =
    rarityRank(best) >= rarityRank('ULTRA_RARE')
      ? 'packRipUltra'
      : rarityRank(best) >= rarityRank('RARE')
        ? 'packRipRare'
        : 'packRipStandard';
  return playSound(name, VOLUMES[name]);
}

/**
 * Card flip, tiered by the rarity just revealed. Legendary pulls use
 * `playLegendaryReveal` instead - callers never pass `LEGENDARY` here.
 */
export function playCardFlip(rarity: RarityTier): Promise<boolean> {
  const name =
    rarityRank(rarity) >= rarityRank('ULTRA_RARE')
      ? 'cardFlipUltraRare'
      : rarityRank(rarity) >= rarityRank('SUPER_RARE')
        ? 'cardFlipSuperRare'
        : rarityRank(rarity) >= rarityRank('RARE')
          ? 'cardFlipRare'
          : 'cardFlipCommon';
  return playSound(name, VOLUMES[name]);
}

/** Dramatic sting for Legendary reveals. */
export function playLegendaryReveal(): Promise<boolean> {
  return playSound('legendaryReveal', VOLUMES.legendaryReveal);
}

/**
 * Preload every one-shot pack sound so the larger rips/stings (up to
 * ~290KB) are already cached by the time a pull calls for them - called
 * once per opening mount. Ambient music preloads itself when it starts,
 * so `bgm` is skipped here. SSR-safe: a no-op without `window.Audio`.
 */
export function preloadPackSounds(): void {
  if (typeof window === 'undefined' || typeof window.Audio === 'undefined') return;
  for (const [name, src] of Object.entries(AUDIO_PATHS)) {
    if (name === 'bgm') continue;
    try {
      const element = new window.Audio(src);
      element.preload = 'auto';
      element.load();
    } catch {
      // Best-effort warmup only - playSound() re-creates the element anyway.
    }
  }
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
