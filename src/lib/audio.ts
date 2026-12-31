/**
 * lib/audio.ts
 * ---------------------------------------------------------------------------
 * Pack-opening sound effects and ambient music, and the battle sounds.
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
 * Original synthesized sounds: MP3 under `public/audio/`, recordings under
 * `design/audio/`.
 */

import type { RarityTier } from './scoring';
import { rarityRank } from './scoring';
import { parseSoundPreference, SOUND_KEY, SOUND_CHANGED_EVENT } from './settings';
const activeSounds = new Set<HTMLAudioElement>();
const activeSources = new Set<AudioBufferSourceNode>();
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
  for (const source of activeSources) {
    try {
      source.stop();
    } catch {}
  }
  activeSources.clear();
  stopBackgroundMusic();
}

/** Pack and battle audio served from `public/audio/`; no navigation/button sounds. */
export const AUDIO_PATHS = {
  /** Ambient loop behind the opening sequence. */
  bgm: '/audio/bgm-ambient.mp3',
  /** Foil tear, pack holds nothing above Uncommon. */
  packRipStandard: '/audio/pack-rip-standard.mp3',
  /** Foil tear, best card is Rare or Super Rare. */
  packRipRare: '/audio/pack-rip-rare.mp3',
  /** Foil tear, best card is Ultra Rare or Legendary. */
  packRipUltra: '/audio/pack-rip-ultra.mp3',
  /** Flip to Common or Uncommon (PC). */
  cardFlipCommon: '/audio/card-flip-common.mp3',
  /** Flip to Rare. */
  cardFlipRare: '/audio/card-flip-rare.mp3',
  /** Flip to Super Rare. */
  cardFlipSuperRare: '/audio/card-flip-super-rare.mp3',
  /** Flip to Ultra Rare. */
  cardFlipUltraRare: '/audio/card-flip-ultra-rare.mp3',
  /** Dramatic sting for Legendary reveals. */
  legendaryReveal: '/audio/legendary-reveal.mp3',
  /** Your answer was right. */
  battleRight: '/audio/battle-right.mp3',
  /** Your answer was wrong, or the clock ran out. */
  battleWrong: '/audio/battle-wrong.mp3',
  /** A card took HP from either player. */
  battleHit: '/audio/battle-hit.mp3',
  /** You won the battle. */
  battleWin: '/audio/battle-win.mp3',
} as const;

export type SoundName = keyof typeof AUDIO_PATHS;

const BATTLE_SOUNDS = ['battleRight', 'battleWrong', 'battleHit', 'battleWin'] as const;
export type BattleSound = (typeof BATTLE_SOUNDS)[number];

/** Every one-shot a pack opening can play. */
const PACK_SOUNDS = (Object.keys(AUDIO_PATHS) as SoundName[]).filter(
  (name) => name !== 'bgm' && !(BATTLE_SOUNDS as readonly string[]).includes(name),
);

/**
 * Per-asset playback volume, gathered in one place so the mix is easy to
 * retune without hunting through call sites. Pack rips are kept low: their
 * recordings are far denser than the flips, and at 0.3 they were hard on the
 * ear (owner, 2026-12-24; a new rip sound is planned). Flips climb from Common up to Ultra Rare so a bigger pull reads
 * as louder, not just longer.
 */
const VOLUMES: Record<Exclude<SoundName, 'bgm'>, number> = {
  packRipStandard: 0.12,
  packRipRare: 0.12,
  packRipUltra: 0.12,
  cardFlipCommon: 0.2,
  cardFlipRare: 0.2,
  cardFlipSuperRare: 0.3,
  cardFlipUltraRare: 0.3,
  legendaryReveal: 0.28,
  battleRight: 0.22,
  battleWrong: 0.2,
  battleHit: 0.3,
  battleWin: 0.28,
};

/**
 * One-shots go through Web Audio when available: decoded buffers start with
 * no element/network latency (the foil rip lands on the tear, not after it)
 * and a low-pass filter rounds off the synthesized WAVs' harsh top end.
 * Without `AudioContext` (old browsers, tests) playback falls back to plain
 * HTML5 `Audio` at the same volumes.
 *
 * A sound that cannot start on time is dropped rather than played late: a
 * rip heard a second after the pack opened reads as a bug, silence does not.
 * Browsers keep an `AudioContext` suspended until a user gesture resumes it
 * (iOS Safari only inside the gesture itself), so `installAudioUnlock()`
 * resumes it on the player's first tap or key press, and a start that still
 * finds it suspended never queues up to burst out on the next tap.
 */
const LOWPASS_HZ = 3200;
/** Longest wait for a suspended context to resume before a one-shot is dropped. */
const MAX_START_DELAY_MS = 150;
/** Longest wait for an HTML5 fallback element to start before it is dropped. */
const MAX_FALLBACK_DELAY_MS = 250;
const RIP_SOUNDS = ['packRipStandard', 'packRipRare', 'packRipUltra'] as const;
let audioContext: AudioContext | null = null;
const decodedBuffers = new Map<string, AudioBuffer>();
const bufferLoads = new Map<string, Promise<AudioBuffer | null>>();

function getAudioContext(): AudioContext | null {
  if (audioContext) return audioContext;
  try {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor || typeof fetch !== 'function') return null;
    audioContext = new Ctor();
    return audioContext;
  } catch {
    return null;
  }
}

function loadBuffer(src: string): Promise<AudioBuffer | null> {
  const existing = bufferLoads.get(src);
  if (existing) return existing;
  const context = getAudioContext();
  if (!context) return Promise.resolve(null);
  const load = fetch(src)
    .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error('fetch'))))
    .then((data) => context.decodeAudioData(data))
    .then((buffer) => {
      decodedBuffers.set(src, buffer);
      return buffer;
    })
    .catch(() => {
      // Falls back to HTML5 Audio at play time; a later preload may retry.
      bufferLoads.delete(src);
      return null;
    });
  bufferLoads.set(src, load);
  return load;
}

const UNLOCK_EVENTS = ['pointerdown', 'touchend', 'keydown', 'click'] as const;
let unlockInstalled = false;

/**
 * Resume (and on iOS, fully unlock with a silent one-sample buffer) the
 * shared context. Only works when called inside a user gesture handler.
 */
function unlockAudioContext(): void {
  const context = getAudioContext();
  if (!context) return;
  try {
    if (context.state !== 'running') void context.resume().catch(() => {});
    const silent = context.createBuffer(1, 1, context.sampleRate);
    const source = context.createBufferSource();
    source.buffer = silent;
    source.connect(context.destination);
    source.start();
  } catch {
    // Best effort: the next gesture tries again.
  }
}

/**
 * Resume the audio context on the player's taps and key presses, so it is
 * already running when an opening plays its rip from a timer or a loaded
 * texture rather than straight from the tap. Idempotent and SSR-safe; the
 * listeners stay (they are passive and cheap) because iOS can suspend the
 * context again after a call or a trip to the background.
 */
export function installAudioUnlock(): void {
  if (unlockInstalled || typeof window === 'undefined') return;
  if (!getAudioContext()) return;
  unlockInstalled = true;
  const unlock = () => {
    if (audioContext?.state !== 'running') unlockAudioContext();
  };
  for (const type of UNLOCK_EVENTS) {
    window.addEventListener(type, unlock, { capture: true, passive: true });
  }
}

/**
 * Seconds of silence a decoded sound opens with. Some browsers (Safari) keep the
 * 50 ms or so that MP3 adds in front, and a rip that late no longer meets the tear.
 */
export function leadingSilence(samples: ArrayLike<number>, sampleRate: number): number {
  const limit = Math.min(samples.length, Math.round(sampleRate * 0.1));
  for (let index = 0; index < limit; index += 1) {
    if (Math.abs(samples[index] ?? 0) > 0.01) return index / sampleRate;
  }
  return 0;
}

function startSource(context: AudioContext, buffer: AudioBuffer, volume: number): boolean {
  try {
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = LOWPASS_HZ;
    const gain = context.createGain();
    gain.gain.value = Math.min(1, Math.max(0, volume));
    source.connect(filter).connect(gain).connect(context.destination);
    activeSources.add(source);
    source.addEventListener('ended', () => activeSources.delete(source), { once: true });
    source.start(0, leadingSilence(buffer.getChannelData(0), buffer.sampleRate));
    return true;
  } catch {
    return false;
  }
}

/**
 * Play a decoded buffer now. `null` means no buffer yet (caller falls back);
 * otherwise resolves whether it actually played. A suspended context gets a
 * short chance to resume; past `MAX_START_DELAY_MS` the sound is dropped
 * instead of being scheduled to burst out whenever the context next wakes.
 */
function playBuffered(src: string, volume: number): Promise<boolean> | null {
  const context = audioContext;
  const buffer = decodedBuffers.get(src);
  if (!context || !buffer) return null;
  if (context.state === 'running') return Promise.resolve(startSource(context, buffer, volume));
  const requestedAt = Date.now();
  return context
    .resume()
    .then(() => {
      if (
        (context.state as AudioContextState) !== 'running' ||
        Date.now() - requestedAt > MAX_START_DELAY_MS ||
        !isSoundEnabled()
      ) {
        return false;
      }
      return startSource(context, buffer, volume);
    })
    .catch(() => false);
}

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
  if (name !== 'bgm') {
    const buffered = playBuffered(AUDIO_PATHS[name], volume);
    if (buffered) return buffered;
    void loadBuffer(AUDIO_PATHS[name]);
  }
  const element = audioElement(AUDIO_PATHS[name], { volume });
  if (!element) return false;
  activeSounds.add(element);
  element.addEventListener?.('ended', () => activeSounds.delete(element), { once: true });
  const requestedAt = Date.now();
  try {
    await element.play();
    // A one-shot that took too long to start (cold fetch, slow decode) would
    // land well after the moment it belongs to: drop it instead.
    const late = name !== 'bgm' && Date.now() - requestedAt > MAX_FALLBACK_DELAY_MS;
    if (late || !isSoundEnabled()) {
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
 * Chance that a pack's rip plays its tier sound instead of the standard one.
 * Rare packs are not guaranteed their special rip: a rip that always matches
 * the pull stops being a surprise. Rarer pulls hit more often, and a miss
 * streak is capped (`PITY_MISSES`) so a player never goes a long stretch of
 * good pulls without ever hearing one.
 */
export const RIP_CHANCE = { rare: 0.4, ultra: 0.6 } as const;
const PITY_MISSES = 3;
let ripMisses = 0;

export function resetRipPity(): void {
  ripMisses = 0;
}

/**
 * Foil tear when the booster opens. A Rare+ pull earns its bigger rip only
 * some of the time (see `RIP_CHANCE`); otherwise the standard rip plays.
 * `random` is injectable for tests.
 */
export function playPackOpen(
  best: RarityTier,
  random: () => number = Math.random,
): Promise<boolean> {
  const tier =
    rarityRank(best) >= rarityRank('ULTRA_RARE')
      ? 'ultra'
      : rarityRank(best) >= rarityRank('RARE')
        ? 'rare'
        : null;
  let name: 'packRipStandard' | 'packRipRare' | 'packRipUltra' = 'packRipStandard';
  if (tier) {
    if (ripMisses >= PITY_MISSES || random() < RIP_CHANCE[tier]) {
      name = tier === 'ultra' ? 'packRipUltra' : 'packRipRare';
      ripMisses = 0;
    } else {
      ripMisses += 1;
    }
  }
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

export function playBattleSound(name: BattleSound): Promise<boolean> {
  return playSound(name, VOLUMES[name]);
}

/** Fetch and decode the battle sounds (18 KB together) before the first one is due. */
export function warmBattleSounds(): void {
  installAudioUnlock();
  if (!isSoundEnabled()) return;
  for (const name of BATTLE_SOUNDS) void loadBuffer(AUDIO_PATHS[name]);
}

/**
 * Start fetching and decoding the three rip sounds (50 KB together) and
 * arm the tap unlock. Call it where packs are picked (the pack page), so
 * the rip is decoded before the player even taps Open. With `after`, the
 * download waits for that load, which the player needs sooner. SSR-safe.
 */
export function warmPackRipSounds(after?: Promise<unknown>): void {
  installAudioUnlock();
  const load = () => {
    // Kilobytes that a player with the sound off would never hear.
    if (!isSoundEnabled()) return;
    for (const name of RIP_SOUNDS) void loadBuffer(AUDIO_PATHS[name]);
  };
  if (after) void after.then(load, load);
  else load();
}

/**
 * Preload every one-shot pack sound - called once per opening mount. The
 * rips load first; flips and the legendary sting follow once the rips are
 * in, so they never compete with the sound the opening needs first. Ambient
 * music preloads itself when it starts, so `bgm` is skipped here. Without
 * Web Audio, HTML5 elements warm the HTTP cache instead. SSR-safe.
 */
export function preloadPackSounds(): void {
  if (typeof window === 'undefined' || !isSoundEnabled()) return;
  if (getAudioContext()) {
    warmPackRipSounds();
    const rips = RIP_SOUNDS.map((name) => loadBuffer(AUDIO_PATHS[name]));
    void Promise.all(rips).then(() => {
      for (const name of PACK_SOUNDS) void loadBuffer(AUDIO_PATHS[name]);
    });
    return;
  }
  if (typeof window.Audio === 'undefined') return;
  for (const name of PACK_SOUNDS) {
    try {
      const element = new window.Audio(AUDIO_PATHS[name]);
      element.preload = 'auto';
      element.load();
    } catch {
      // Best-effort warmup only - playSound() re-creates the element anyway.
    }
  }
}

/** True once every rip is decoded, or when Web Audio is unavailable. */
export function packRipSoundsReady(): boolean {
  if (typeof window === 'undefined' || !getAudioContext()) return true;
  return RIP_SOUNDS.every((name) => decodedBuffers.has(AUDIO_PATHS[name]));
}

/**
 * Resolves once the rips are decoded (or failed to load), or after
 * `timeoutMs`, whichever comes first, so an automatic tear can wait a
 * moment for its sound without ever stalling the opening.
 */
export function whenPackRipSoundsReady(timeoutMs: number): Promise<void> {
  if (packRipSoundsReady()) return Promise.resolve();
  const loads = RIP_SOUNDS.map((name) => loadBuffer(AUDIO_PATHS[name]));
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    void Promise.all(loads).then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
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
