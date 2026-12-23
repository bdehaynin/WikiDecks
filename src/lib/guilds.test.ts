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
  BATTLE_PARTICIPATION_POINTS,
  BATTLE_VICTORY_POINTS,
  canReceiveGift,
  collectionValue,
  DUEL_WIN_SCORE_POINTS,
  GIFT_DAILY_CAP,
  giftDayKey,
  giftPointsForRarity,
  giftsReceivedToday,
  guildNameReserved,
  guildScore,
  MONTHLY_PAYOUTS,
  monthlyPayouts,
  nextLeaderAfterLeave,
  parseGuildInput,
  parseMessageInput,
  playerScore,
  previousSeasonKey,
  rankGuilds,
  rankPlayers,
  seasonKey,
} from './guilds';

// ---------------------------------------------------------------------------
// Guild creation input
// ---------------------------------------------------------------------------

describe('parseGuildInput', () => {
  it('accepts a name plus tag and nulls the optionals', () => {
    expect(parseGuildInput({ name: '  Lore Keepers ', tag: 'lore' })).toEqual({
      ok: true,
      input: {
        name: 'Lore Keepers',
        description: null,
        iconUrl: null,
        tag: 'LORE',
        emblemConfig: null,
        accessType: 'OPEN',
      },
    });
  });

  it('accepts a full body', () => {
    expect(
      parseGuildInput({
        name: 'Lore Keepers',
        tag: 'LORE',
        description: 'We read so you bleed.',
        iconUrl: 'https://upload.wikimedia.org/badge.png',
        emblemConfig: { sigil: 'quill' },
        accessType: 'private',
      }),
    ).toEqual({
      ok: true,
      input: {
        name: 'Lore Keepers',
        tag: 'LORE',
        description: 'We read so you bleed.',
        iconUrl: 'https://upload.wikimedia.org/badge.png',
        emblemConfig: { sigil: 'quill' },
        accessType: 'PRIVATE',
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

  it('keeps names that could pass for the game itself', () => {
    expect(parseGuildInput({ name: 'WikiDecks Staff' })).toEqual({
      ok: false,
      reason: 'NAME_RESERVED',
    });
    expect(parseGuildInput({ name: 'Wiki-Decks Official' })).toEqual({
      ok: false,
      reason: 'NAME_RESERVED',
    });
    expect(parseGuildInput({ name: "Newcomers' Lodge" })).toEqual({
      ok: false,
      reason: 'NAME_RESERVED',
    });
    expect(guildNameReserved('Moderators')).toBe(true);
    expect(guildNameReserved('Support')).toBe(true);
    // Ordinary names that merely contain a short word stay allowed.
    expect(guildNameReserved('Tech Support Group')).toBe(false);
    expect(guildNameReserved('The Footnotes')).toBe(false);
  });

  it('refuses an offensive name, tag or description', () => {
    const fine = { name: 'The Footnotes', tag: 'FOOT', description: 'We read.' };
    expect(parseGuildInput(fine).ok).toBe(true);
    for (const change of [{ name: 'Hitler Club' }, { tag: 'KKK' }, { description: 'nazi club' }])
      expect(parseGuildInput({ ...fine, ...change })).toEqual({ ok: false, reason: 'OFFENSIVE' });
  });

  it('caps descriptions at a tagline', () => {
    expect(parseGuildInput({ name: 'ABC', description: 'x'.repeat(201) })).toEqual({
      ok: false,
      reason: 'DESCRIPTION_TOO_LONG',
    });
    expect(parseGuildInput({ name: 'ABC', description: 42 })).toEqual({
      ok: false,
      reason: 'DESCRIPTION_TOO_LONG',
    });
  });

  it('only allows remote http(s) badge URLs', () => {
    expect(parseGuildInput({ name: 'ABC', tag: 'ABC', iconUrl: 'javascript:alert(1)' })).toEqual({
      ok: false,
      reason: 'BAD_ICON_URL',
    });
    expect(parseGuildInput({ name: 'ABC', tag: 'ABC', iconUrl: '/relative.png' })).toEqual({
      ok: false,
      reason: 'BAD_ICON_URL',
    });
  });

  it('requires a 3-4 char alphanumeric tag', () => {
    expect(parseGuildInput({ name: 'Lore Keepers' })).toEqual({ ok: false, reason: 'BAD_TAG' });
    expect(parseGuildInput({ name: 'Lore Keepers', tag: 'AB' })).toEqual({
      ok: false,
      reason: 'BAD_TAG',
    });
    expect(parseGuildInput({ name: 'Lore Keepers', tag: 'ABCDE' })).toEqual({
      ok: false,
      reason: 'BAD_TAG',
    });
  });

  it('rejects unknown access modes and oversized emblems', () => {
    expect(parseGuildInput({ name: 'ABC', tag: 'ABC', accessType: 'SECRET' })).toEqual({
      ok: false,
      reason: 'BAD_ACCESS',
    });
    expect(parseGuildInput({ name: 'ABC', tag: 'ABC', emblemConfig: [1, 2] })).toEqual({
      ok: false,
      reason: 'BAD_EMBLEM',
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
    expect(parseMessageInput({ content: 'x'.repeat(1001) })).toEqual({
      ok: false,
      reason: 'CONTENT_TOO_LONG',
    });
    expect(parseMessageInput({ content: 'x'.repeat(1000) })).toEqual({
      ok: true,
      content: 'x'.repeat(1000),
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

// ---------------------------------------------------------------------------
// Monthly board: gift points, daily caps, battle points, payouts, seasons
// ---------------------------------------------------------------------------

describe('giftPointsForRarity', () => {
  it('scales generosity with sacrifice up the rarity ladder', () => {
    const ladder = [
      giftPointsForRarity('COMMON'),
      giftPointsForRarity('PC'),
      giftPointsForRarity('RARE'),
      giftPointsForRarity('SUPER_RARE'),
      giftPointsForRarity('ULTRA_RARE'),
      giftPointsForRarity('LEGENDARY'),
    ] as const;
    expect(ladder).toEqual([100, 200, 300, 500, 1000, 2000]);
    for (let i = 1; i < ladder.length; i += 1) {
      expect(ladder[i]).toBeGreaterThan(ladder[i - 1] as number);
    }
  });
});

describe('daily gift cap', () => {
  // 2026-10-09 12:00 UTC: a fixed "today" for cap rollover tests.
  const noon = Date.UTC(2026, 9, 9, 12, 0, 0);
  const todayKey = giftDayKey(noon);

  it('caps each member at one received card per day', () => {
    expect(GIFT_DAILY_CAP).toBe(1);
    expect(giftsReceivedToday(0, todayKey, noon)).toBe(0);
    expect(canReceiveGift(0, todayKey, noon)).toBe(true);
    expect(giftsReceivedToday(1, todayKey, noon)).toBe(1);
    expect(canReceiveGift(1, todayKey, noon)).toBe(false);
    expect(canReceiveGift(7, todayKey, noon)).toBe(false);
  });

  it('rolls the cap without a cron job: stale stamps read as empty', () => {
    expect(giftsReceivedToday(1, '2026-10-08', noon)).toBe(0);
    expect(canReceiveGift(1, '2026-10-08', noon)).toBe(true);
    expect(giftsReceivedToday(1, null, noon)).toBe(0);
    expect(canReceiveGift(9, null, noon)).toBe(true);
  });

  it('keys days in UTC (YYYY-MM-DD)', () => {
    expect(todayKey).toBe('2026-10-09');
    expect(giftDayKey(Date.UTC(2026, 0, 1, 0, 30, 0))).toBe('2026-01-01');
  });
});

describe('battle guild points', () => {
  it('pays victory above participation', () => {
    expect(BATTLE_PARTICIPATION_POINTS).toBe(5);
    expect(BATTLE_VICTORY_POINTS).toBe(15);
    expect(BATTLE_VICTORY_POINTS).toBeGreaterThan(BATTLE_PARTICIPATION_POINTS);
  });
});

describe('monthlyPayouts', () => {
  it('pays the top three guilds 5000/3000/1000', () => {
    expect(MONTHLY_PAYOUTS).toEqual([5000, 3000, 1000]);
    const payouts = monthlyPayouts([
      { guildId: 'c', monthlyPoints: 10 },
      { guildId: 'a', monthlyPoints: 90 },
      { guildId: 'b', monthlyPoints: 40 },
      { guildId: 'd', monthlyPoints: 5 },
    ]);
    expect(payouts).toEqual([
      { guildId: 'a', place: 1, coins: 5000 },
      { guildId: 'b', place: 2, coins: 3000 },
      { guildId: 'c', place: 3, coins: 1000 },
    ]);
  });

  it('shares placement on ties (both leaders take first)', () => {
    expect(
      monthlyPayouts([
        { guildId: 'b', monthlyPoints: 100 },
        { guildId: 'a', monthlyPoints: 100 },
        { guildId: 'c', monthlyPoints: 50 },
      ]),
    ).toEqual([
      { guildId: 'a', place: 1, coins: 5000 },
      { guildId: 'b', place: 1, coins: 5000 },
      { guildId: 'c', place: 3, coins: 1000 },
    ]);
  });

  it('skips scoreless guilds and stops after third place', () => {
    expect(monthlyPayouts([])).toEqual([]);
    expect(monthlyPayouts([{ guildId: 'a', monthlyPoints: 0 }])).toEqual([]);
    const payouts = monthlyPayouts([
      { guildId: 'a', monthlyPoints: 50 },
      { guildId: 'b', monthlyPoints: 40 },
      { guildId: 'c', monthlyPoints: 30 },
      { guildId: 'd', monthlyPoints: 20 },
      { guildId: 'e', monthlyPoints: 0 },
    ]);
    expect(payouts).toHaveLength(3);
    expect(payouts.every((entry) => entry.guildId !== 'd' && entry.guildId !== 'e')).toBe(true);
  });
});

describe('season keys', () => {
  it('formats UTC months and steps back across year boundaries', () => {
    expect(seasonKey(Date.UTC(2026, 0, 15))).toBe('2026-01');
    expect(previousSeasonKey(Date.UTC(2026, 1, 10))).toBe('2026-01');
    expect(previousSeasonKey(Date.UTC(2026, 0, 1))).toBe('2025-12');
  });
});
