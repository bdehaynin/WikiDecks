/** Profile assembly: database-aggregated stats plus owned pinned copies. */

import 'server-only';

import { collectionStats } from './collection-tools';
import type { AvatarCardView } from '@/lib/avatar';
import type { PinnedBadge } from '@/lib/profile-customization';
import { prisma } from '@/lib/prisma';
import { catalogueTotal } from '@/lib/server/catalogue-counts';
import { avatarCardSelect, toAvatarCardView } from '../avatar';
import { resolveShowcase, type ShowcaseCardView, type ShowcaseView } from './showcase';
import { collectBattleTotals } from './battle-record';
import { profileBadges } from './profile-customization';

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
  /** Card picture across the top; `focalY` is the part shown. */
  cover: AvatarCardView | null;
  guild: { id: string; name: string } | null;
  badges: PinnedBadge[];
  /** What a game-run account does, shown on its profile; null for players. */
  houseNote: string | null;
  joinedAt: string;
  lastSeenAt: string | null;
  public: boolean;
  collectionStats: Awaited<ReturnType<typeof collectionStats>>;
  stats: ProfileStats;
  completion: { owned: number; total: number; percent: number };
  /** Cards on the player's wishlist, for the Wishlist tab's count. */
  wishlistCount: number;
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
      avatarFrame: true,
      avatarCard: { select: avatarCardSelect },
      coverCardId: true,
      coverFocalY: true,
      coverCard: { select: avatarCardSelect },
      pinnedBadges: true,
      showcaseSlots: true,
      showcaseSnapshots: true,
      showcaseGalleryNames: true,
      showcaseLayouts: true,
      profilePublic: true,
      createdAt: true,
      lastSeenAt: true,
      showcaseCards: true,
      showcaseTheme: true,
      showcaseThemes: true,
      isHouse: true,
      isBot: true,
      bio: true,
      guildMembership: { select: { guild: { select: { id: true, name: true } } }, take: 1 },
      _count: { select: { collection: true, profileWishlist: true } },
    },
  });
  if (!user) return { profile: null };

  const [battles, auctionsWon, tradesCompleted, catalogueSize] = await Promise.all([
    // Same terms as the achievements and the Hall of Fame (`battle-record.ts`):
    // every battle system, a forfeit before the first attack counts for
    // nobody, and topping a group battle room is a win.
    collectBattleTotals(userId),
    prisma.auction.count({
      where: { highestBidderId: userId, status: { in: ['SOLD', 'COMPLETED'] } },
    }),
    prisma.trade.count({
      where: { status: 'ACCEPTED', OR: [{ senderId: userId }, { receiverId: userId }] },
    }),
    catalogueTotal(),
  ]);

  const [stats, badges, copies] = await Promise.all([
    collectionStats(userId),
    profileBadges(userId, user.pinnedBadges),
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
    layouts: user.showcaseLayouts,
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
        profileTitle: user.profileTitle || null,
        avatar: user.avatar,
        avatarCard: toAvatarCardView(user),
        isHouse: user.isHouse === true,
        isBot: user.isBot === true,
      },
      cover: toAvatarCardView({
        avatarCardId: user.coverCardId,
        avatarFocalX: 50,
        avatarFocalY: user.coverFocalY,
        avatarCard: user.coverCard,
      }),
      guild: user.guildMembership?.[0]?.guild ?? null,
      badges,
      houseNote: user.isHouse === true ? (user.bio ?? null) : null,
      stats: {
        cards: user._count.collection,
        duelsPlayed: battles.played,
        duelsWon: battles.won,
        auctionsWon,
        tradesCompleted,
      },
      completion: {
        owned: uniqueCardsOwned,
        total: catalogueSize,
        percent: catalogueSize > 0 ? Math.round((uniqueCardsOwned / catalogueSize) * 100) : 0,
      },
      wishlistCount: user._count.profileWishlist,
      showcase,
    },
  };
}
