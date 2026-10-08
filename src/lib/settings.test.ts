/**
 * lib/settings.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for settings preference parsing. Storage I/O lives behind the
 * hooks (jsdom-dependent); the parse rules — defaults and degradation —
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
  it('defaults to off', () => {
    expect(parseArtworkBlur(null)).toBe(false);
    expect(parseArtworkBlur(undefined)).toBe(false);
    expect(parseArtworkBlur('')).toBe(false);
  });

  it('honours an explicit on', () => {
    expect(parseArtworkBlur('on')).toBe(true);
  });
});
