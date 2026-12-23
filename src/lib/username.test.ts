/**
 * lib/username.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for display-name validation: trimming, the 3-20 window and
 * the alphanumeric-plus-`_-` alphabet.
 */

import { describe, expect, it } from 'vitest';

import {
  hasBotLabel,
  parseUsername,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  usernameBlocked,
  sameUsername,
} from './username';

describe('parseUsername', () => {
  it('accepts trimmed names in the 3-20 window', () => {
    expect(parseUsername('  Ada_Love-9 ')).toEqual({ ok: true, username: 'Ada_Love-9' });
    expect(parseUsername('abc')).toEqual({ ok: true, username: 'abc' });
    expect(parseUsername('x'.repeat(USERNAME_MAX_LENGTH))).toEqual({
      ok: true,
      username: 'x'.repeat(USERNAME_MAX_LENGTH),
    });
    expect(USERNAME_MIN_LENGTH).toBe(3);
    expect(USERNAME_MAX_LENGTH).toBe(24);
  });

  it('rejects empties', () => {
    expect(parseUsername('')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(parseUsername('   ')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(parseUsername(null)).toEqual({ ok: false, reason: 'EMPTY' });
  });

  it('rejects short and long names', () => {
    expect(parseUsername('ab')).toEqual({ ok: false, reason: 'BAD_LENGTH' });
    expect(parseUsername('x'.repeat(USERNAME_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: 'BAD_LENGTH',
    });
  });

  it('rejects characters outside the alphabet', () => {
    expect(parseUsername('Ada Lovelace')).toEqual({ ok: false, reason: 'BAD_CHARS' });
    expect(parseUsername('ada@home')).toEqual({ ok: false, reason: 'BAD_CHARS' });
    expect(parseUsername('naïve')).toEqual({ ok: false, reason: 'BAD_CHARS' });
  });
});

describe('bot name label', () => {
  it('reserves names ending in PNJ for players run by the game', () => {
    for (const name of ['Marginalia_PNJ', 'foo-pnj', 'BarPNJ', 'x_p-n_j']) {
      expect(hasBotLabel(name)).toBe(true);
      expect(usernameBlocked(name)).toBe(true);
    }
    for (const name of ['PNJfan', 'Pinja', 'Marginalia']) {
      expect(hasBotLabel(name)).toBe(false);
    }
  });
});

describe('usernameBlocked', () => {
  it("refuses any name containing the game's own name, however written", () => {
    for (const name of [
      'WikiDecks',
      'wiki-decks',
      'WikiDecks_Team',
      'TheWikiDecksStaff',
      'RunByTheGame',
    ]) {
      expect(usernameBlocked(name)).toBe(true);
    }
  });

  it('keeps staff words as exact matches, so ordinary names that contain them stay allowed', () => {
    expect(usernameBlocked('Admin')).toBe(true);
    expect(usernameBlocked('Support')).toBe(true);
    expect(usernameBlocked('Badminton')).toBe(false);
    expect(usernameBlocked('SupportiveFriend')).toBe(false);
    expect(usernameBlocked('Wikipedia_fan')).toBe(false);
  });
});

describe('sameUsername', () => {
  it('escapes the characters a case-insensitive match treats as wildcards', () => {
    expect(sameUsername('al_ce').equals).toBe('al\\_ce');
    expect(sameUsername('a%\\').equals).toBe('a\\%\\\\');
    expect(sameUsername('Alice')).toEqual({ equals: 'Alice', mode: 'insensitive' });
  });
});
