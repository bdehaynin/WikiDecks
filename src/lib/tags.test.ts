/**
 * lib/tags.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for player-defined card tags.
 *
 * Pure validation: cleaning, de-duplication and set limits. The route
 * stores whatever parses here, so these tests are the feature's contract.
 */

import { describe, expect, it } from 'vitest';

import {
  MAX_TAGS_PER_CARD,
  normalizeTag,
  parseTagList,
  stripTagHashes,
  TAG_MAX_LENGTH,
} from './tags';

describe('stripTagHashes', () => {
  it('strips pasted hash prefixes, bare text untouched', () => {
    expect(stripTagHashes('#fire')).toBe('fire');
    expect(stripTagHashes('##fire')).toBe('fire');
    expect(stripTagHashes('fire')).toBe('fire');
    expect(stripTagHashes('#')).toBe('');
  });
});

describe('normalizeTag', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeTag('  trade   bait ')).toBe('trade bait');
  });

  it('strips leading hashes before validating', () => {
    expect(normalizeTag('#trade-bait')).toBe('trade-bait');
    expect(normalizeTag('  ##deck   fire  ')).toBe('deck fire');
    expect(normalizeTag('#')).toBeNull();
    expect(normalizeTag('###')).toBeNull();
  });

  it('rejects blanks, non-strings and over-long tags', () => {
    expect(normalizeTag('   ')).toBeNull();
    expect(normalizeTag(null)).toBeNull();
    expect(normalizeTag(42)).toBeNull();
    expect(normalizeTag('x'.repeat(TAG_MAX_LENGTH + 1))).toBeNull();
    expect(normalizeTag('x'.repeat(TAG_MAX_LENGTH))).toBe('x'.repeat(TAG_MAX_LENGTH));
  });
});

describe('parseTagList', () => {
  it('accepts a clean set', () => {
    expect(parseTagList(['trade-bait', 'deck fire'])).toEqual({
      ok: true,
      tags: ['trade-bait', 'deck fire'],
    });
  });

  it('drops blanks and non-strings, dedupes case-insensitively', () => {
    expect(parseTagList(['Alpha', '', '  ', null, 'ALPHA', 'beta'])).toEqual({
      ok: true,
      tags: ['Alpha', 'beta'],
    });
  });

  it('stores tags bare: pasted hashes are stripped, never doubled', () => {
    expect(parseTagList(['#Viennoiseries', '##Physicists', '#'])).toEqual({
      ok: true,
      tags: ['Viennoiseries', 'Physicists'],
    });
    expect(parseTagList(['#Alpha', 'alpha'])).toEqual({ ok: true, tags: ['Alpha'] });
  });

  it('rejects non-arrays and over-long entries', () => {
    expect(parseTagList('nope')).toEqual({ ok: false, reason: 'NOT_AN_ARRAY' });
    expect(parseTagList(['ok', 'x'.repeat(TAG_MAX_LENGTH + 1)] as unknown)).toEqual({
      ok: false,
      reason: 'TAG_TOO_LONG',
      tag: 'x'.repeat(TAG_MAX_LENGTH + 1),
    });
  });

  it('caps the set at ten tags', () => {
    const eleven = Array.from({ length: MAX_TAGS_PER_CARD + 1 }, (_, i) => `tag-${i}`);
    expect(parseTagList(eleven)).toEqual({
      ok: false,
      reason: 'TOO_MANY_TAGS',
      limit: MAX_TAGS_PER_CARD,
    });
    expect(parseTagList(eleven.slice(0, MAX_TAGS_PER_CARD)).ok).toBe(true);
  });
});
