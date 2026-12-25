/** Reads and saves a player's profile choices, checking that each one was earned. */

import 'server-only';

import { prisma } from '@/lib/prisma';
import { COLLECTION_SET_REWARDS } from '../collection-set-rewards';
import {
  AVATAR_FRAMES,
  pinnableBadges,
  shownBadges,
  WORLD_FIRST_BADGE,
  type BadgeInfo,
  type PinnedBadge,
  type ProfileCustomization,
} from '../profile-customization';
import { getAchievementProgress } from './achievements';

async function unlockedCodes(userId: string): Promise<Set<string>> {
  const rows = await prisma.userAchievement.findMany({
    where: { userId },
    select: { achievement: { select: { code: true } } },
  });
  return new Set(rows.map((row) => row.achievement.code));
}

function countWorldFirsts(userId: string): Promise<number> {
  return prisma.card.count({ where: { firstPulledByUserId: userId } });
}

/** The badges on a profile. Reads nothing for the many players who pinned none. */
export async function profileBadges(
  userId: string,
  pinned: readonly string[],
): Promise<PinnedBadge[]> {
  if (pinned.length === 0) return [];
  const [unlocked, worldFirsts] = await Promise.all([
    unlockedCodes(userId),
    pinned.includes(WORLD_FIRST_BADGE) ? countWorldFirsts(userId) : 0,
  ]);
  return shownBadges(pinned, unlocked, worldFirsts);
}

export interface CustomizationOptions {
  /** `from` is the finished set, null for a title won elsewhere. */
  titles: { title: string; from: string | null }[];
  badges: BadgeInfo[];
  worldFirsts: number;
  /** Codes of the frames the player has earned. */
  frames: string[];
}

/** Everything the player can choose from on the Customize screen. */
export async function customizationOptions(userId: string): Promise<CustomizationOptions | null> {
  const [user, progress, worldFirsts] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { unlockedProfileTitles: true } }),
    // Records goals reached since the last look, so a save right after finds them.
    getAchievementProgress(userId),
    countWorldFirsts(userId),
  ]);
  if (!user || !progress) return null;
  const unlocked = new Set(
    progress.entries.filter((entry) => entry.unlocked).map((entry) => entry.code),
  );
  return {
    titles: user.unlockedProfileTitles.map((title) => ({
      title,
      from: COLLECTION_SET_REWARDS.find((set) => set.rewardTitle === title)?.setName ?? null,
    })),
    badges: pinnableBadges(unlocked, worldFirsts),
    worldFirsts,
    frames: AVATAR_FRAMES.filter((frame) => unlocked.has(frame.code)).map((frame) => frame.code),
  };
}

export type SaveCustomizationResult = 'ok' | 'no_user' | 'cover_not_owned' | 'not_earned';

export async function saveCustomization(
  userId: string,
  input: ProfileCustomization,
): Promise<SaveCustomizationResult> {
  const [user, unlocked] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { coverCardId: true, profileTitle: true, unlockedProfileTitles: true },
    }),
    unlockedCodes(userId),
  ]);
  if (!user) return 'no_user';

  if (
    input.title !== null &&
    input.title !== user.profileTitle &&
    !user.unlockedProfileTitles.includes(input.title)
  ) {
    return 'not_earned';
  }
  if (input.frame !== null && !unlocked.has(input.frame)) return 'not_earned';
  const badges = input.badges.filter((code) => code !== WORLD_FIRST_BADGE);
  if (!badges.every((code) => unlocked.has(code))) return 'not_earned';
  if (input.badges.includes(WORLD_FIRST_BADGE) && (await countWorldFirsts(userId)) === 0) {
    return 'not_earned';
  }
  // Like the profile picture, a cover stays after its card is traded away.
  if (input.cover && input.cover.cardId !== user.coverCardId) {
    const copy = await prisma.userCard.findFirst({
      where: { userId, cardId: input.cover.cardId },
      select: { id: true },
    });
    if (!copy) return 'cover_not_owned';
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      coverCardId: input.cover?.cardId ?? null,
      ...(input.cover ? { coverFocalY: input.cover.focalY } : {}),
      // Null would let the next title earned show by itself: right for a player who has
      // none yet, wrong for one who chose to hide theirs.
      profileTitle: input.title ?? (user.unlockedProfileTitles.length > 0 ? '' : null),
      pinnedBadges: input.badges,
      avatarFrame: input.frame,
    },
  });
  return 'ok';
}
