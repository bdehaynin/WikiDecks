/**
 * lib/settings.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for settings preference parsing. Storage I/O lives behind the
 * hooks (jsdom-dependent); the parse rules - defaults and degradation -
 * are pure and pinned here.
 */

import { describe, expect, it } from 'vitest';

import { parseArtworkBlur, parseSoundPreference } from './settings';

describe('parseSoundPreference', () => {
  it('defaults to on', () => {
    expect(parseSoundPreference(null)).toBe(true);
    expect(parseSoundPreference(undefined)).toBe(true);
    expect(parseSoundPreference('')).toBe(true);
    expect(parseSoundPreference('yes')).toBe(true);
  });

  it('honours an explicit off', () => {
    expect(parseSoundPreference('off')).toBe(false);
  });
});

describe('parseArtworkBlur', () => {
  it('defaults to on', () => {
    expect(parseArtworkBlur(null)).toBe(true);
    expect(parseArtworkBlur(undefined)).toBe(true);
    expect(parseArtworkBlur('')).toBe(true);
    expect(parseArtworkBlur('on')).toBe(true);
    expect(parseArtworkBlur('yes')).toBe(true);
  });

  it('honours an explicit off', () => {
    expect(parseArtworkBlur('off')).toBe(false);
  });
});
