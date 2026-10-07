/**
 * lib/guilds.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for guild input parsing, leadership succession and leaderboard
 * scoring.
 *
 * Everything here is pure: no database, no network. The properties under
 * test are that a guild can never be left leaderless while it has members,
 * that boards sort deterministically, and that collecting and fighting both
 * move a player's score.
 */

import { describe, expect, it } from 'vitest';

import {
  collectionValue,
  DUEL_WIN_SCORE_POINTS,
  guildScore,
  nextLeaderAfterLeave,
  parseGuildInput,
  parseMessageInput,
  playerScore,
  rankGuilds,
  rankPlayers,
} from './guilds';

// ---------------------------------------------------------------------------
// Guild creation input
// ---------------------------------------------------------------------------

describe('parseGuildInput', () => {
  it('accepts a bare name and nulls the optionals', () => {
    expect(parseGuildInput({ name: '  Lore Keepers ' })).toEqual({
      ok: true,
      input: { name: 'Lore Keepers', description: null, iconUrl: null },
    });
  });

  it('accepts a full body', () => {
    expect(
      parseGuildInput({
        name: 'Lore Keepers',
        description: 'We read so you bleed.',
        iconUrl: 'https://example.com/badge.png',
      }),
    ).toEqual({
      ok: true,
      input: {
        name: 'Lore Keepers',
        description: 'We read so you bleed.',
        iconUrl: 'https://example.com/badge.png',
      },
    });
  });

  it('rejects missing and stub names', () => {
    expect(parseGuildInput({})).toEqual({ ok: false, reason: 'NAME_REQUIRED' });
    expect(parseGuildInput({ name: '  ' })).toEqual({ ok: false, reason: 'NAME_REQUIRED' });
    expect(parseGuildInput({ name: 'AB' })).toEqual({ ok: false, reason: 'NAME_TOO_SHORT' });
    expect(parseGuildInput({ name: 'x'.repeat(31) })).toEqual({
      ok: false,
      reason: 'NAME_TOO_LONG',
    });
  });

  it('caps descriptions at a tagline', () => {
    expect(parseGuildInput({ name: 'ABC', description: 'x'.repeat(281) })).toEqual({
      ok: false,
      reason: 'DESCRIPTION_TOO_LONG',
    });
    expect(parseGuildInput({ name: 'ABC', description: 42 })).toEqual({
      ok: false,
      reason: 'DESCRIPTION_TOO_LONG',
    });
  });

  it('only allows remote http(s) badge URLs', () => {
    expect(parseGuildInput({ name: 'ABC', iconUrl: 'javascript:alert(1)' })).toEqual({
      ok: false,
      reason: 'BAD_ICON_URL',
    });
    expect(parseGuildInput({ name: 'ABC', iconUrl: '/relative.png' })).toEqual({
      ok: false,
      reason: 'BAD_ICON_URL',
    });
  });
});

// ---------------------------------------------------------------------------
// Chat input
// ---------------------------------------------------------------------------

describe('parseMessageInput', () => {
  it('trims content', () => {
    expect(parseMessageInput({ content: '  gl hf  ' })).toEqual({ ok: true, content: 'gl hf' });
  });

  it('rejects empty and oversized messages', () => {
    expect(parseMessageInput({})).toEqual({ ok: false, reason: 'CONTENT_REQUIRED' });
    expect(parseMessageInput({ content: '   ' })).toEqual({
      ok: false,
      reason: 'CONTENT_REQUIRED',
    });
    expect(parseMessageInput({ content: 'x'.repeat(501) })).toEqual({
      ok: false,
      reason: 'CONTENT_TOO_LONG',
    });
    expect(parseMessageInput({ content: 'x'.repeat(500) })).toEqual({
      ok: true,
      content: 'x'.repeat(500),
    });
  });
});

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

describe('collectionValue', () => {
  it('sums card power across the binder', () => {
    // COMMON carries no rarity bonus, so the value is exactly atk + def.
    expect(
      collectionValue([
        { atk: 100, def: 80, rarity: 'COMMON' },
        { atk: 50, def: 50, rarity: 'COMMON' },
      ]),
    ).toBe(100 + 80 + 50 + 50);
  });

  it('values rarer cards above identical stats', () => {
    const common = collectionValue([{ atk: 100, def: 100, rarity: 'COMMON' }]);
    const legendary = collectionValue([{ atk: 100, def: 100, rarity: 'LEGENDARY' }]);
    expect(legendary).toBeGreaterThan(common);
  });

  it('is zero for an empty binder', () => {
    expect(collectionValue([])).toBe(0);
  });
});

describe('playerScore', () => {
  it('pays a bounty per duel won', () => {
    const cards = [{ atk: 100, def: 100, rarity: 'COMMON' as const }];
    expect(playerScore(cards, 0)).toBe(collectionValue(cards));
    expect(playerScore(cards, 4)).toBe(collectionValue(cards) + 4 * DUEL_WIN_SCORE_POINTS);
  });

  it('lets a duelist outrank a collector', () => {
    const collector = playerScore([{ atk: 200, def: 200, rarity: 'COMMON' as const }], 0);
    const duelist = playerScore([], 10);
    expect(duelist).toBeGreaterThan(collector);
  });

  it('floors negative win counts at zero', () => {
    const cards = [{ atk: 100, def: 100, rarity: 'COMMON' as const }];
    expect(playerScore(cards, -3)).toBe(collectionValue(cards));
  });
});

describe('guildScore', () => {
  it('sums member scores', () => {
    expect(guildScore([100, 250, 0])).toBe(350);
    expect(guildScore([])).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

describe('rankPlayers', () => {
  const base = { avatar: null as string | null, achievements: [] as string[] };

  it('sorts by score descending', () => {
    const ranked = rankPlayers([
      { userId: 'b', username: 'b', cardCount: 1, duelsWon: 0, score: 100, ...base },
      { userId: 'a', username: 'a', cardCount: 1, duelsWon: 0, score: 300, ...base },
      { userId: 'c', username: 'c', cardCount: 1, duelsWon: 0, score: 200, ...base },
    ]);
    expect(ranked.map((entry) => entry.userId)).toEqual(['a', 'c', 'b']);
  });

  it('breaks score ties on card count, then username', () => {
    const ranked = rankPlayers([
      { userId: 'z', username: 'zeta', cardCount: 5, duelsWon: 0, score: 100, ...base },
      { userId: 'a', username: 'alpha', cardCount: 5, duelsWon: 0, score: 100, ...base },
      { userId: 'm', username: 'mid', cardCount: 9, duelsWon: 0, score: 100, ...base },
    ]);
    expect(ranked.map((entry) => entry.userId)).toEqual(['m', 'a', 'z']);
  });
});

describe('rankGuilds', () => {
  it('sorts by score, then roster size, then name', () => {
    const ranked = rankGuilds([
      { guildId: '1', name: 'Zulu', memberCount: 9, cardCount: 9, score: 50 },
      { guildId: '2', name: 'Alpha', memberCount: 3, cardCount: 3, score: 50 },
      { guildId: '3', name: 'Top', memberCount: 1, cardCount: 1, score: 500 },
      { guildId: '4', name: 'Beta', memberCount: 3, cardCount: 3, score: 50 },
    ]);
    expect(ranked.map((entry) => entry.guildId)).toEqual(['3', '1', '2', '4']);
  });
});

// ---------------------------------------------------------------------------
// Succession
// ---------------------------------------------------------------------------

describe('nextLeaderAfterLeave', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 9, n));

  it('returns null when nobody remains', () => {
    expect(nextLeaderAfterLeave([])).toBeNull();
  });

  it('promotes the longest-standing remaining member', () => {
    expect(
      nextLeaderAfterLeave([
        { userId: 'new', joinedAt: day(5) },
        { userId: 'old', joinedAt: day(2) },
        { userId: 'mid', joinedAt: day(3) },
      ]),
    ).toBe('old');
  });

  it('breaks joinedAt ties deterministically by user id', () => {
    expect(
      nextLeaderAfterLeave([
        { userId: 'user-b', joinedAt: day(2) },
        { userId: 'user-a', joinedAt: day(2) },
      ]),
    ).toBe('user-a');
  });

  it('accepts ISO strings as well as Dates', () => {
    expect(nextLeaderAfterLeave([{ userId: 'solo', joinedAt: day(1).toISOString() }])).toBe('solo');
  });
});
