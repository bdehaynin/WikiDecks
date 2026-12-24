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
  resetRipPity,
  RIP_CHANCE,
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
  beforeEach(() => resetRipPity());

  it('always plays the standard rip for Common and Uncommon pulls', async () => {
    await playPackOpen('COMMON', () => 0);
    await playPackOpen('PC', () => 0);
    expect(played).toEqual([AUDIO_PATHS.packRipStandard, AUDIO_PATHS.packRipStandard]);
  });

  it('plays the tier rip only when the roll lands inside its chance', async () => {
    await playPackOpen('SUPER_RARE', () => RIP_CHANCE.rare - 0.01);
    await playPackOpen('SUPER_RARE', () => RIP_CHANCE.rare);
    await playPackOpen('LEGENDARY', () => RIP_CHANCE.ultra - 0.01);
    await playPackOpen('ULTRA_RARE', () => RIP_CHANCE.ultra);
    expect(played).toEqual([
      AUDIO_PATHS.packRipRare,
      AUDIO_PATHS.packRipStandard,
      AUDIO_PATHS.packRipUltra,
      AUDIO_PATHS.packRipStandard,
    ]);
  });

  it('forces the tier rip after three misses in a row, then resets', async () => {
    const miss = () => 0.99;
    await playPackOpen('RARE', miss);
    await playPackOpen('RARE', miss);
    await playPackOpen('RARE', miss);
    await playPackOpen('RARE', miss);
    await playPackOpen('RARE', miss);
    expect(played).toEqual([
      AUDIO_PATHS.packRipStandard,
      AUDIO_PATHS.packRipStandard,
      AUDIO_PATHS.packRipStandard,
      AUDIO_PATHS.packRipRare,
      AUDIO_PATHS.packRipStandard,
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
      .filter(([name]) => name !== 'bgm' && !name.startsWith('battle'))
      .map(([, src]) => src);
    expect(played).toEqual(expect.arrayContaining(oneShots));
    expect(played).not.toContain(AUDIO_PATHS.bgm);
    expect(played).not.toContain(AUDIO_PATHS.battleWin);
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
