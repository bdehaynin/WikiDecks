/** Profile assembly: database-aggregated stats plus owned pinned copies. */

import 'server-only';

import { collectionStats } from './collection-tools';
import type { AvatarCardView } from '@/lib/avatar';
import { prisma } from '@/lib/prisma';
import { catalogueTotal } from '@/lib/server/catalogue-counts';
import { avatarCardSelect, toAvatarCardView } from '../avatar';
import { resolveShowcase, type ShowcaseCardView, type ShowcaseView } from './showcase';
import { TACTICAL_STATUS } from './battles';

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
    profileTitle: string | null;
    avatar: string | null;
    avatarCard: AvatarCardView | null;
    /** Game-run account (the starter-guild guides), not a player. */
    isHouse: boolean;
    /** A player run by the game: labelled, takes no messages. */
    isBot: boolean;
  };
  /** What a game-run account does, shown on its profile; null for players. */
  houseNote: string | null;
  joinedAt: string;
  lastSeenAt: string | null;
  public: boolean;
  collectionStats: Awaited<ReturnType<typeof collectionStats>>;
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
      profileTitle: true,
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
      isHouse: true,
      isBot: true,
      bio: true,
      _count: { select: { collection: true, duelsWon: true } },
    },
  });
  if (!user) return { profile: null };

  const [
    legacyDuelsPlayed,
    tacticalDuelsPlayed,
    tacticalDuelsWon,
    wikiBattlesPlayed,
    wikiBattlesWon,
    auctionsWon,
    tradesCompleted,
    catalogueSize,
  ] = await Promise.all([
    prisma.duel.count({ where: { challengerId: userId } }),
    // Tactical duels (the active 1v1 battle system) are a separate model
    // from the legacy `Duel` rows above; both must count toward "played".
    prisma.tacticalDuel.count({
      where: {
        status: TACTICAL_STATUS.COMPLETED,
        OR: [{ challengerId: userId }, { opponentId: userId }],
      },
    }),
    prisma.tacticalDuel.count({ where: { winnerId: userId } }),
    // Wiki battles replaced tactical duels as the 1v1 mode on /battle; the
    // winner lives in the battle state.
    prisma.wikiBattle.count({
      where: {
        status: 'completed',
        OR: [{ challengerId: userId }, { opponentId: userId }],
      },
    }),
    prisma.wikiBattle.count({
      where: { status: 'completed', state: { path: ['winnerId'], equals: userId } },
    }),
    prisma.auction.count({
      where: { highestBidderId: userId, status: { in: ['SOLD', 'COMPLETED'] } },
    }),
    prisma.trade.count({
      where: { status: 'ACCEPTED', OR: [{ senderId: userId }, { receiverId: userId }] },
    }),
    catalogueTotal(),
  ]);
  const duelsPlayed = legacyDuelsPlayed + tacticalDuelsPlayed + wikiBattlesPlayed;

  const [stats, copies] = await Promise.all([
    collectionStats(userId),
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
        profileTitle: user.profileTitle,
        avatar: user.avatar,
        avatarCard: toAvatarCardView(user),
        isHouse: user.isHouse === true,
        isBot: user.isBot === true,
      },
      houseNote: user.isHouse === true ? (user.bio ?? null) : null,
      stats: {
        cards: user._count.collection,
        duelsPlayed,
        duelsWon: user._count.duelsWon + tacticalDuelsWon + wikiBattlesWon,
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
