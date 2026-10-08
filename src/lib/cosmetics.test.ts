/**
 * lib/cosmetics.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for pack-opening cosmetics: catalogue integrity, id parsing
 * with safe fallbacks, and the scissors-cut gesture math.
 */

import { describe, expect, it } from 'vitest';

import {
  backgroundById,
  cutComplete,
  cutProgress,
  DEFAULT_BACKGROUND_ID,
  DEFAULT_MAT_ID,
  matById,
  parseBackgroundId,
  parseMatId,
  PLAY_MATS,
  ROOM_BACKGROUNDS,
} from './cosmetics';

describe('catalogue', () => {
  it('ships four mats and three backgrounds with unique ids', () => {
    expect(PLAY_MATS.map((mat) => mat.id)).toEqual([
      'default-felt',
      'neon-cyberpunk',
      'royal-velvet',
      'holographic-wood',
    ]);
    expect(ROOM_BACKGROUNDS).toHaveLength(3);
    for (const mat of PLAY_MATS) {
      expect(mat.surface.length).toBeGreaterThan(0);
      expect(mat.rail.length).toBeGreaterThan(0);
    }
    for (const room of ROOM_BACKGROUNDS) {
      expect(room.backdrop.length).toBeGreaterThan(0);
    }
  });

  it('falls back to defaults for unknown ids', () => {
    expect(matById('nope').id).toBe(DEFAULT_MAT_ID);
    expect(matById(null).id).toBe(DEFAULT_MAT_ID);
    expect(backgroundById('nope').id).toBe(DEFAULT_BACKGROUND_ID);
    expect(parseMatId('neon-cyberpunk')).toBe('neon-cyberpunk');
    expect(parseMatId('junk')).toBe(DEFAULT_MAT_ID);
    expect(parseBackgroundId('deep-space')).toBe('deep-space');
    expect(parseBackgroundId(null)).toBe(DEFAULT_BACKGROUND_ID);
  });
});

describe('cutProgress', () => {
  it('maps seal position to 0–1, clamped', () => {
    expect(cutProgress(0, 0, 200)).toBe(0);
    expect(cutProgress(100, 0, 200)).toBe(0.5);
    expect(cutProgress(200, 0, 200)).toBe(1);
    expect(cutProgress(-50, 0, 200)).toBe(0);
    expect(cutProgress(500, 0, 200)).toBe(1);
  });

  it('degrades garbage geometry to zero', () => {
    expect(cutProgress(NaN, 0, 200)).toBe(0);
    expect(cutProgress(100, 0, 0)).toBe(0);
    expect(cutProgress(100, 0, -10)).toBe(0);
  });

  it('completes past the tear threshold', () => {
    expect(cutComplete(0.91)).toBe(false);
    expect(cutComplete(0.92)).toBe(true);
    expect(cutComplete(1)).toBe(true);
  });
});
