/** Profile assembly: database-aggregated stats and experience, plus owned pinned copies. */

import 'server-only';

import { collectionStats } from './collection-tools';
import type { AvatarCardView } from '@/lib/avatar';
import { Prisma } from '@/generated/prisma/client';
import { RARITY_POWER_BONUS } from '@/lib/scoring';
import { DUEL_WIN_SCORE_POINTS } from '@/lib/guilds';
import { levelForXp } from '@/lib/levels';
import { prisma } from '@/lib/prisma';
import { avatarCardSelect, toAvatarCardView } from '../avatar';
import { resolveShowcase, type ShowcaseCardView, type ShowcaseView } from './showcase';

export interface ProfileStats {
  cards: number;
  duelsPlayed: number;
  duelsWon: number;
  auctionsWon: number;
  tradesCompleted: number;
}

/** One framed card (shared with the showcase engine). */
export type ProfileShowcaseCard = ShowcaseCardView;

export interface PlayerProfile {
  user: {
    id: string;
    username: string;
    avatar: string | null;
    avatarCard: AvatarCardView | null;
  };
  joinedAt: string;
  lastSeenAt: string | null;
  public: boolean;
  collectionStats: Awaited<ReturnType<typeof collectionStats>>;
  level: number;
  levelProgress: { current: number; needed: number };
  experience: number;
  stats: ProfileStats;
  completion: { owned: number; total: number; percent: number };
  showcase: ShowcaseView;
}

export async function getPlayerProfile(userId: string): Promise<{ profile: PlayerProfile | null }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      avatar: true,
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarCard: { select: avatarCardSelect },
      showcaseSlots: true,
      showcaseSnapshots: true,
      showcaseGalleryNames: true,
      profilePublic: true,
      createdAt: true,
      lastSeenAt: true,
      showcaseCards: true,
      showcaseTheme: true,
      showcaseThemes: true,
      _count: { select: { collection: true, duelsWon: true } },
    },
  });
  if (!user) return { profile: null };

  const [duelsPlayed, auctionsWon, tradesCompleted, catalogueSize] = await Promise.all([
    prisma.duel.count({ where: { challengerId: userId } }),
    prisma.auction.count({
      where: { highestBidderId: userId, status: { in: ['SOLD', 'COMPLETED'] } },
    }),
    prisma.trade.count({
      where: { status: 'ACCEPTED', OR: [{ senderId: userId }, { receiverId: userId }] },
    }),
    prisma.card.count(),
  ]);

  const [stats, totals, copies] = await Promise.all([
    collectionStats(userId),
    prisma.$queryRaw<Array<{ power: bigint }>>(Prisma.sql`
      SELECT COALESCE(SUM(c.atk + c.def + CASE c.rarity::text
        WHEN 'COMMON' THEN ${RARITY_POWER_BONUS.COMMON} WHEN 'PC' THEN ${RARITY_POWER_BONUS.PC}
        WHEN 'RARE' THEN ${RARITY_POWER_BONUS.RARE} WHEN 'SUPER_RARE' THEN ${RARITY_POWER_BONUS.SUPER_RARE}
        WHEN 'ULTRA_RARE' THEN ${RARITY_POWER_BONUS.ULTRA_RARE} WHEN 'LEGENDARY' THEN ${RARITY_POWER_BONUS.LEGENDARY}
        ELSE 0 END), 0)::bigint AS power
      FROM user_cards uc JOIN cards c ON c.id = uc."cardId" WHERE uc."userId" = ${userId}
    `),
    prisma.userCard.findMany({
      where: { userId, id: { in: user.showcaseCards.filter(Boolean) } },
      select: {
        id: true,
        isFullArt: true,
        isShiny: true,
        card: {
          select: {
            id: true,
            wikiTitle: true,
            displayTitle: true,
            snippet: true,
            pageviews: true,
            pageUrl: true,
            imageUrl: true,
            customImageUrl: true,
            rarity: true,
            atk: true,
            def: true,
            isSensitive: true,
          },
        },
      },
    }),
  ]);
  const experience = Number(totals[0]?.power ?? 0) + user._count.duelsWon * DUEL_WIN_SCORE_POINTS;
  const { level, current, needed } = levelForXp(experience);
  const uniqueCardsOwned = stats.totalUnique;

  // Showcase uses only explicitly selected copies, in their stored slots.
  const showcase = resolveShowcase({
    storedIds: user.showcaseCards,
    slots: user.showcaseSlots,
    totalCards: user._count.collection,
    snapshots: user.showcaseSnapshots,
    galleryNames: user.showcaseGalleryNames,
    themeId: user.showcaseTheme,
    themeIds: user.showcaseThemes,
    copies,
  });

  return {
    profile: {
      joinedAt: user.createdAt.toISOString(),
      lastSeenAt: user.lastSeenAt?.toISOString() ?? null,
      public: user.profilePublic,
      collectionStats: stats,
      user: {
        id: user.id,
        username: user.username,
        avatar: user.avatar,
        avatarCard: toAvatarCardView(user),
      },
      level,
      levelProgress: { current, needed },
      experience,
      stats: {
        cards: user._count.collection,
        duelsPlayed,
        duelsWon: user._count.duelsWon,
        auctionsWon,
        tradesCompleted,
      },
      completion: {
        owned: uniqueCardsOwned,
        total: catalogueSize,
        percent: catalogueSize > 0 ? Math.round((uniqueCardsOwned / catalogueSize) * 100) : 0,
      },
      showcase,
    },
  };
}
