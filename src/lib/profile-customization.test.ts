import { describe, expect, it } from 'vitest';

import { achievementByCode } from './achievements';
import {
  AVATAR_FRAMES,
  badgeInfo,
  BETA_TESTER_BADGE,
  isBetaTester,
  parseCustomization,
  pinnableBadges,
  shownBadges,
  WORLD_FIRST_BADGE,
} from './profile-customization';

describe('badges', () => {
  it('offers each series once, at its highest tier, hardest first', () => {
    const unlocked = new Set(['WINS_5', 'WINS_10', 'WINS_25', 'TRADES_1', 'GONE_FROM_CATALOGUE']);
    expect(pinnableBadges(unlocked, 2).map((badge) => badge.code)).toEqual([
      WORLD_FIRST_BADGE,
      'WINS_25',
      'TRADES_1',
    ]);
    expect(pinnableBadges(new Set(), 0)).toEqual([]);
  });

  it('raises a pinned badge to the tier reached since', () => {
    expect(shownBadges(['WINS_5'], new Set(['WINS_5', 'WINS_10']), 0)).toEqual([
      { code: 'WINS_10' },
    ]);
  });

  it('shows only what was earned, a series once and never more than three', () => {
    const unlocked = new Set(['WINS_5', 'WINS_10', 'TRADES_1', 'SALES_3', 'GOD_ATK']);
    expect(shownBadges(['WINS_5', 'WINS_10', 'STREAK_10'], unlocked, 0)).toEqual([
      { code: 'WINS_10' },
    ]);
    expect(shownBadges([WORLD_FIRST_BADGE], unlocked, 0)).toEqual([]);
    expect(
      shownBadges([WORLD_FIRST_BADGE, 'WINS_10', 'TRADES_1', 'SALES_3'], unlocked, 12),
    ).toEqual([{ code: WORLD_FIRST_BADGE, count: 12 }, { code: 'WINS_10' }, { code: 'TRADES_1' }]);
  });

  it('draws Legendary achievements apart from other collection ones', () => {
    expect(badgeInfo('TEN_LEGENDARY')?.kind).toBe('legendary');
    expect(badgeInfo('COLLECT_100')?.kind).toBe('collection');
    expect(badgeInfo('NOPE')).toBeNull();
  });
});

describe('beta tester badge', () => {
  const player = {
    createdAt: new Date('2030-01-10T12:00:00Z'),
    packsOpened: 1,
    isBot: false,
    isHouse: false,
  };

  it('goes to everyone who played before the end of the beta', () => {
    expect(isBetaTester(player, '2030-01-10T12:00:01Z')).toBe(true);
    expect(isBetaTester(player, '2030-01-10T12:00:00Z')).toBe(false);
    for (const running of [undefined, '', 'soon']) expect(isBetaTester(player, running)).toBe(true);
  });

  it('never goes to a bot, or to an account that opened no pack', () => {
    expect(isBetaTester({ ...player, packsOpened: 0 }, undefined)).toBe(false);
    expect(isBetaTester({ ...player, isBot: true }, undefined)).toBe(false);
    expect(isBetaTester({ ...player, isHouse: true }, undefined)).toBe(false);
  });

  it('can be pinned and shown like an earned one', () => {
    const unlocked = new Set([BETA_TESTER_BADGE, 'WINS_25']);
    expect(pinnableBadges(unlocked, 0).map((badge) => badge.name)).toEqual([
      'Beta tester',
      badgeInfo('WINS_25')!.name,
    ]);
    expect(shownBadges([BETA_TESTER_BADGE], unlocked, 0)).toEqual([{ code: BETA_TESTER_BADGE }]);
    expect(shownBadges([BETA_TESTER_BADGE], new Set(), 0)).toEqual([]);
  });
});

it('ties every frame to a real achievement', () => {
  for (const frame of AVATAR_FRAMES) expect(achievementByCode(frame.code)).not.toBeNull();
});

describe('parseCustomization', () => {
  const plain = { cover: null, title: null, badges: [], frame: null };

  it('reads a full and an empty choice', () => {
    expect(parseCustomization(plain)).toEqual(plain);
    const full = {
      cover: { cardId: 'c1', focalY: 20 },
      title: 'Moonshot Pioneer',
      badges: [WORLD_FIRST_BADGE, 'WINS_25'],
      frame: 'WINS_25',
    };
    expect(parseCustomization(full)).toEqual(full);
  });

  it.each([
    [{ ...plain, cover: undefined }],
    [{ ...plain, cover: { cardId: '' } }],
    [{ ...plain, cover: { cardId: 'c1', focalY: 101 } }],
    [{ ...plain, title: '' }],
    [{ ...plain, badges: 'WINS_25' }],
    [{ ...plain, badges: ['WINS_25', 'WINS_25'] }],
    [{ ...plain, badges: ['WINS_5', 'TRADES_1', 'SALES_3', 'GOD_ATK'] }],
    [{ ...plain, badges: [{}] }],
    [{ ...plain, frame: 'WINS_5' }],
  ])('refuses %j', (body) => {
    expect(parseCustomization(body)).toBeNull();
  });
});
