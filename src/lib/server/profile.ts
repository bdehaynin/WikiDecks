/**
 * lib/server/profile.ts
 * ---------------------------------------------------------------------------
 * Profile assembly: level, lifetime stats, showcase cards and catalogue
 * completion.
 *
 * Experience equals the leaderboard score (collection power + duel bounty),
 * so the level on a profile always agrees with the rank on the board. Stats
 * that need no formula (duels played, auctions won, trades completed) come
 * from row counts; the top-5 showcase is scored in JS because card power
 * has no SQL equivalent.
 */

import 'server-only';

import type { AvatarCardView } from '@/lib/avatar';
import { experienceFor, levelForXp } from '@/lib/levels';
import { prisma } from '@/lib/prisma';
import { countDistinctOwnedCards } from '@/lib/profile-completion';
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
      showcaseCards: true,
      showcaseTheme: true,
      showcaseThemes: true,
      collection: {
        select: {
          id: true,
          isFullArt: true,
          isShiny: true,
          card: {
            select: {
              id: true,
              snippet: true,
              pageviews: true,
              pageUrl: true,
              displayTitle: true,
              imageUrl: true,
              customImageUrl: true,
              wikiTitle: true,
              rarity: true,
              atk: true,
              def: true,
              isSensitive: true,
            },
          },
        },
      },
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

  const experience = experienceFor(
    user.collection.map((row) => row.card),
    user._count.duelsWon,
  );
  const { level, current, needed } = levelForXp(experience);
  const uniqueCardsOwned = countDistinctOwnedCards(user.collection.map((row) => row.card.id));

  // Customizable showcase (stored picks, or the strongest fallback when
  // nothing was ever picked). Power has no SQL equivalent, so the frame is
  // still scored in JS from the same collection rows.
  const showcase = resolveShowcase({
    storedIds: user.showcaseCards,
    slots: user.showcaseSlots,
    themeId: user.showcaseTheme,
    themeIds: user.showcaseThemes,
    copies: user.collection,
  });

  return {
    profile: {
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
