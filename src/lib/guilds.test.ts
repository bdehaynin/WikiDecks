/**
 * lib/guilds.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for guild roles, scoring and message validation.
 *
 * Pure logic only — membership transitions themselves (join/leave/promote)
 * live in transactions inside the routes and need a database, so they are
 * covered by review plus the atomic patterns already proven elsewhere, not
 * here.
 */

import { describe, expect, it } from 'vitest';

import {
  canManageRoles,
  guildRoleRank,
  GUILD_MESSAGE_MAX_LENGTH,
  isGuildRole,
  rankBoard,
  scoreCollection,
  validateGuildName,
  validateMessageContent,
} from './guilds';

describe('isGuildRole', () => {
  it('accepts exactly the three ranks', () => {
    expect(isGuildRole('LEADER')).toBe(true);
    expect(isGuildRole('OFFICER')).toBe(true);
    expect(isGuildRole('MEMBER')).toBe(true);
  });

  it('rejects everything else, including case variants', () => {
    expect(isGuildRole('leader')).toBe(false);
    expect(isGuildRole('ADMIN')).toBe(false);
    expect(isGuildRole('')).toBe(false);
    expect(isGuildRole(null)).toBe(false);
    expect(isGuildRole(undefined)).toBe(false);
    expect(isGuildRole(42)).toBe(false);
  });
});

describe('guildRoleRank', () => {
  it('orders leader above officer above member', () => {
    expect(guildRoleRank('LEADER')).toBeGreaterThan(guildRoleRank('OFFICER'));
    expect(guildRoleRank('OFFICER')).toBeGreaterThan(guildRoleRank('MEMBER'));
  });
});

describe('canManageRoles', () => {
  it('restricts role management to the leader', () => {
    expect(canManageRoles('LEADER')).toBe(true);
    expect(canManageRoles('OFFICER')).toBe(false);
    expect(canManageRoles('MEMBER')).toBe(false);
  });
});

describe('validateGuildName', () => {
  it('accepts ordinary names with surrounding whitespace trimmed', () => {
    expect(validateGuildName('The Footnotes')).toBeNull();
    expect(validateGuildName('  Quiz Knights_99  ')).toBeNull();
    expect(validateGuildName('ABC')).toBeNull();
  });

  it('rejects short, long and illegal names', () => {
    expect(validateGuildName('AB')).toContain('at least 3');
    expect(validateGuildName('x'.repeat(25))).toContain('at most 24');
    expect(validateGuildName('Bad! Name?')).toContain('only contain');
    expect(validateGuildName('')).toContain('at least 3');
    expect(validateGuildName('   ')).toContain('at least 3');
  });

  it('rejects non-strings', () => {
    expect(validateGuildName(null)).toContain('must be a string');
    expect(validateGuildName(123)).toContain('must be a string');
  });
});

describe('validateMessageContent', () => {
  it('accepts normal chat and collapses whitespace', () => {
    expect(validateMessageContent('  gg   everyone  ')).toEqual({
      ok: true,
      content: 'gg everyone',
    });
  });

  it('rejects empty and oversized messages', () => {
    expect(validateMessageContent('')).toEqual({ ok: false, error: 'Message cannot be empty.' });
    expect(validateMessageContent('   \n\t  ')).toEqual({
      ok: false,
      error: 'Message cannot be empty.',
    });
    const tooLong = validateMessageContent('x'.repeat(GUILD_MESSAGE_MAX_LENGTH + 1));
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.error).toContain(`at most ${GUILD_MESSAGE_MAX_LENGTH}`);
    expect(validateMessageContent('x'.repeat(GUILD_MESSAGE_MAX_LENGTH)).ok).toBe(true);
  });

  it('rejects non-strings', () => {
    expect(validateMessageContent(null)).toEqual({
      ok: false,
      error: 'Message content must be a string.',
    });
  });
});

describe('scoreCollection', () => {
  it('sums power and ignores garbage', () => {
    expect(scoreCollection([{ power: 100 }, { power: 55 }])).toBe(155);
    expect(scoreCollection([])).toBe(0);
    expect(scoreCollection([{ power: NaN }, { power: -5 }, { power: 40 }])).toBe(40);
  });

  it('rounds fractional power', () => {
    expect(scoreCollection([{ power: 10.6 }])).toBe(11);
  });
});

describe('rankBoard', () => {
  it('orders highest-score first', () => {
    const ranked = rankBoard([
      { id: 'b', score: 10 },
      { id: 'a', score: 30 },
      { id: 'c', score: 20 },
    ]);
    expect(ranked.map((entry) => entry.id)).toEqual(['a', 'c', 'b']);
  });

  it('breaks ties deterministically by id', () => {
    const first = rankBoard([
      { id: 'b', score: 10 },
      { id: 'a', score: 10 },
    ]);
    const second = rankBoard([
      { id: 'a', score: 10 },
      { id: 'b', score: 10 },
    ]);
    expect(first.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(second.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('does not mutate the input', () => {
    const entries = [
      { id: 'b', score: 10 },
      { id: 'a', score: 30 },
    ];
    rankBoard(entries);
    expect(entries[0]?.id).toBe('b');
  });
});
