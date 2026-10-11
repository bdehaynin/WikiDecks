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
  startBackgroundMusic,
  stopBackgroundMusic,
} from './audio';

const played: string[] = [];
let shouldReject = false;

class MockAudio {
  src: string;
  loop = false;
  volume = 1;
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
    await expect(playSound('packOpen')).resolves.toBe(true);
    expect(played).toEqual([AUDIO_PATHS.packOpen]);
  });

  it('stays silent without constructing audio when muted', async () => {
    window.localStorage.setItem(SOUND_KEY, 'off');
    await expect(playSound('packOpen')).resolves.toBe(false);
    expect(played).toEqual([]);
  });

  it('resolves false instead of throwing when playback is blocked', async () => {
    shouldReject = true;
    await expect(playSound('cardFlip')).resolves.toBe(false);
  });

  it('maps each trigger to its placeholder path', async () => {
    await playPackOpen();
    await playCardFlip();
    await playLegendaryReveal();
    expect(played).toEqual([
      AUDIO_PATHS.packOpen,
      AUDIO_PATHS.cardFlip,
      AUDIO_PATHS.legendaryReveal,
    ]);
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
