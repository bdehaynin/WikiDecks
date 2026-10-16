// @vitest-environment jsdom
/**
 * lib/audio.test.ts
 * ---------------------------------------------------------------------------
 * Audio manager: the settings mute switch gates every trigger, missing or
 * blocked playback resolves `false` instead of throwing, and the ambient
 * loop starts once and stops cleanly.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SOUND_KEY } from './settings';
import {
  AUDIO_PATHS,
  isSoundEnabled,
  playCardFlip,
  playLegendaryReveal,
  playPackOpen,
  playSound,
  preloadPackSounds,
  startBackgroundMusic,
  stopBackgroundMusic,
} from './audio';

const played: string[] = [];
let shouldReject = false;

class MockAudio {
  src: string;
  loop = false;
  volume = 1;
  preload = '';
  paused = true;
  constructor(src: string) {
    played.push(src);
    this.src = src;
  }
  play(): Promise<void> {
    this.paused = false;
    return shouldReject ? Promise.reject(new Error('blocked')) : Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  load(): void {}
}

beforeEach(() => {
  vi.clearAllMocks();
  played.length = 0;
  shouldReject = false;
  window.localStorage.clear();
  vi.stubGlobal('Audio', MockAudio);
  stopBackgroundMusic();
});

afterEach(() => {
  stopBackgroundMusic();
  vi.unstubAllGlobals();
});

describe('isSoundEnabled', () => {
  it('defaults to on and honours the settings mute switch', () => {
    expect(isSoundEnabled()).toBe(true);
    window.localStorage.setItem(SOUND_KEY, 'off');
    expect(isSoundEnabled()).toBe(false);
    window.localStorage.setItem(SOUND_KEY, 'on');
    expect(isSoundEnabled()).toBe(true);
  });
});

describe('playSound', () => {
  it('plays the named asset when sound is on', async () => {
    await expect(playSound('packRipStandard')).resolves.toBe(true);
    expect(played).toEqual([AUDIO_PATHS.packRipStandard]);
  });

  it('stays silent without constructing audio when muted', async () => {
    window.localStorage.setItem(SOUND_KEY, 'off');
    await expect(playSound('packRipStandard')).resolves.toBe(false);
    expect(played).toEqual([]);
  });

  it('resolves false instead of throwing when playback is blocked', async () => {
    shouldReject = true;
    await expect(playSound('cardFlipCommon')).resolves.toBe(false);
  });
});

describe('playPackOpen', () => {
  it('maps the best delivered rarity to its tiered rip file', async () => {
    await playPackOpen('COMMON');
    await playPackOpen('PC');
    await playPackOpen('RARE');
    await playPackOpen('SUPER_RARE');
    await playPackOpen('ULTRA_RARE');
    await playPackOpen('LEGENDARY');
    expect(played).toEqual([
      AUDIO_PATHS.packRipStandard,
      AUDIO_PATHS.packRipStandard,
      AUDIO_PATHS.packRipRare,
      AUDIO_PATHS.packRipRare,
      AUDIO_PATHS.packRipUltra,
      AUDIO_PATHS.packRipUltra,
    ]);
  });
});

describe('playCardFlip', () => {
  it('maps the revealed rarity to its tiered flip file', async () => {
    await playCardFlip('COMMON');
    await playCardFlip('PC');
    await playCardFlip('RARE');
    await playCardFlip('SUPER_RARE');
    await playCardFlip('ULTRA_RARE');
    expect(played).toEqual([
      AUDIO_PATHS.cardFlipCommon,
      AUDIO_PATHS.cardFlipCommon,
      AUDIO_PATHS.cardFlipRare,
      AUDIO_PATHS.cardFlipSuperRare,
      AUDIO_PATHS.cardFlipUltraRare,
    ]);
  });
});

describe('playLegendaryReveal', () => {
  it('always plays the legendary sting', async () => {
    await playLegendaryReveal();
    expect(played).toEqual([AUDIO_PATHS.legendaryReveal]);
  });
});

describe('preloadPackSounds', () => {
  it('warms every one-shot asset but not the ambient loop', () => {
    preloadPackSounds();
    const oneShots = Object.entries(AUDIO_PATHS)
      .filter(([name]) => name !== 'bgm')
      .map(([, src]) => src);
    expect(played).toEqual(expect.arrayContaining(oneShots));
    expect(played).not.toContain(AUDIO_PATHS.bgm);
  });
});

describe('background music', () => {
  it('loops the ambient track once and stops cleanly', () => {
    expect(startBackgroundMusic()).toBe(true);
    expect(startBackgroundMusic()).toBe(true);
    expect(played.filter((src) => src === AUDIO_PATHS.bgm)).toHaveLength(1);
    stopBackgroundMusic();
    expect(startBackgroundMusic()).toBe(true);
    expect(played.filter((src) => src === AUDIO_PATHS.bgm)).toHaveLength(2);
  });

  it('refuses to start while muted', () => {
    window.localStorage.setItem(SOUND_KEY, 'off');
    expect(startBackgroundMusic()).toBe(false);
    expect(played).toEqual([]);
  });
});
