/**
 * lib/profile-customization.ts
 * ---------------------------------------------------------------------------
 * What a player can change on their profile: the cover, the title, up to
 * three pinned badges and the frame around their picture. Pure rules, no I/O.
 *
 * Nothing here is bought. Badges and frames come from achievements, titles
 * from finished sets, and the cover from a card the player owns.
 */

import { ACHIEVEMENT_SERIES, achievementByCode } from './achievements';
import { AVATAR_FOCAL_DEFAULT, isAvatarFocal } from './avatar';

export const MAX_PINNED_BADGES = 3;

/** Not an achievement: cards this player was the first of all to pull. */
export const WORLD_FIRST_BADGE = 'WORLD_FIRST';

/** For everyone who played during the beta. Nobody can earn it afterwards. */
export const BETA_TESTER_BADGE = 'BETA_TESTER';

/**
 * Whether an account belongs to a beta tester. `betaEndsAt` is an ISO date (`BETA_ENDS_AT`);
 * while it is not set, or cannot be read, the beta is still running.
 */
export function isBetaTester(
  player: { createdAt: Date; packsOpened: number; isBot: boolean; isHouse: boolean },
  betaEndsAt: string | undefined,
): boolean {
  if (player.isBot || player.isHouse || !(player.packsOpened > 0)) return false;
  const end = Date.parse(betaEndsAt ?? '');
  return Number.isNaN(end) || player.createdAt.getTime() < end;
}

/** Look of a badge; the component maps it to an icon and a colour. */
export type BadgeKind =
  | 'world_first'
  | 'beta_tester'
  | 'legendary'
  | 'collection'
  | 'trading'
  | 'battles'
  | 'auctions'
  | 'wealth'
  | 'guild';

export interface BadgeInfo {
  code: string;
  name: string;
  /** What it took, in the achievement's own words. */
  description: string;
  kind: BadgeKind;
}

export function badgeInfo(code: string): BadgeInfo | null {
  if (code === WORLD_FIRST_BADGE) {
    return {
      code,
      name: 'World first',
      description: 'Be the first player ever to pull a card.',
      kind: 'world_first',
    };
  }
  if (code === BETA_TESTER_BADGE) {
    return {
      code,
      name: 'Beta tester',
      description: 'Played WikiDecks before its launch.',
      kind: 'beta_tester',
    };
  }
  const achievement = achievementByCode(code);
  if (!achievement) return null;
  return {
    code,
    name: achievement.name,
    description: achievement.description,
    kind: achievement.series === 'legendary' ? 'legendary' : achievement.category,
  };
}

/** The highest tier reached in the badge's series: a pinned Duelist becomes Champion by itself. */
export function highestTier(code: string, unlocked: ReadonlySet<string>): string {
  const series = achievementByCode(code)?.series;
  const tiers = series ? (ACHIEVEMENT_SERIES[series] ?? []) : [];
  return tiers.filter((tier) => unlocked.has(tier)).at(-1) ?? code;
}

/** Badges a player can pin: one per series, at its highest tier, best known first. */
export function pinnableBadges(unlocked: ReadonlySet<string>, worldFirsts: number): BadgeInfo[] {
  const codes = [...unlocked].filter(
    (code) => achievementByCode(code) !== null && highestTier(code, unlocked) === code,
  );
  // The achievement's reward follows how hard it is.
  const worth = (code: string) => achievementByCode(code)?.rewardWB ?? 0;
  codes.sort((a, b) => worth(b) - worth(a) || a.localeCompare(b));
  if (unlocked.has(BETA_TESTER_BADGE)) codes.unshift(BETA_TESTER_BADGE);
  if (worldFirsts > 0) codes.unshift(WORLD_FIRST_BADGE);
  return codes.map(badgeInfo).filter((badge): badge is BadgeInfo => badge !== null);
}

export interface PinnedBadge {
  code: string;
  /** Cards pulled first, for the World first badge. */
  count?: number;
}

/** The badges a profile shows: only earned ones, each series once, at its highest tier. */
export function shownBadges(
  pinned: readonly string[],
  unlocked: ReadonlySet<string>,
  worldFirsts: number,
): PinnedBadge[] {
  const shown = new Map<string, PinnedBadge>();
  for (const code of pinned) {
    if (code === WORLD_FIRST_BADGE) {
      if (worldFirsts > 0) shown.set(code, { code, count: worldFirsts });
    } else if (unlocked.has(code)) {
      const best = highestTier(code, unlocked);
      shown.set(best, { code: best });
    }
  }
  return [...shown.values()].slice(0, MAX_PINNED_BADGES);
}

export interface AvatarFrame {
  /** The achievement that unlocks it. */
  code: string;
  background: string;
}

/** Easiest first. The frame has the name of its achievement. */
export const AVATAR_FRAMES: readonly AvatarFrame[] = [
  {
    code: 'COLLECT_250',
    background: 'linear-gradient(135deg, #f8fafc, #94a3b8 45%, #475569 70%, #e2e8f0)',
  },
  {
    code: 'FIVE_LEGENDARY',
    background: 'linear-gradient(135deg, #ddd6fe, #7c3aed 45%, #4c1d95 70%, #c4b5fd)',
  },
  {
    code: 'WINS_25',
    background: 'linear-gradient(135deg, #fecaca, #dc2626 45%, #7f1d1d 70%, #fca5a5)',
  },
  {
    code: 'AUCTION_WINS_75',
    background: 'linear-gradient(135deg, #bae6fd, #0284c7 45%, #0c4a6e 70%, #7dd3fc)',
  },
  {
    code: 'FORTY_LEGENDARY',
    background: 'linear-gradient(135deg, #fff3b0, #e29a12 40%, #8a5600 65%, #ffe08a)',
  },
  {
    code: 'COLLECT_100000',
    background: 'conic-gradient(#4fae7c, #5ea2e8, #9a7ff0, #ec7fbf, #eda72e, #4fae7c)',
  },
];

export function avatarFrame(code: string | null | undefined): AvatarFrame | null {
  return AVATAR_FRAMES.find((frame) => frame.code === code) ?? null;
}

export interface ProfileCustomization {
  cover: { cardId: string; focalY: number } | null;
  /** Null hides the title. */
  title: string | null;
  badges: string[];
  frame: string | null;
}

/** Read a save request. Whether the player earned each choice is the server's check. */
export function parseCustomization(body: Record<string, unknown>): ProfileCustomization | null {
  const { cover, title, badges, frame } = body;

  let parsedCover: ProfileCustomization['cover'] = null;
  if (cover !== null) {
    if (typeof cover !== 'object' || cover === undefined) return null;
    const { cardId, focalY = AVATAR_FOCAL_DEFAULT } = cover as Record<string, unknown>;
    if (typeof cardId !== 'string' || !cardId || !isAvatarFocal(focalY)) return null;
    parsedCover = { cardId, focalY };
  }
  if (title !== null && (typeof title !== 'string' || !title)) return null;
  if (
    !Array.isArray(badges) ||
    badges.length > MAX_PINNED_BADGES ||
    new Set(badges).size !== badges.length ||
    !badges.every((code): code is string => typeof code === 'string' && badgeInfo(code) !== null)
  ) {
    return null;
  }
  if (frame !== null && (typeof frame !== 'string' || !avatarFrame(frame))) return null;
  return { cover: parsedCover, title, badges, frame };
}
