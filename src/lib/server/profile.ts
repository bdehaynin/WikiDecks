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

import { computePower, RARITY_LABELS } from '@/lib/scoring';
import { resolveCardImage } from '@/lib/artwork-overrides';
import type { AvatarCardView } from '@/lib/avatar';
import { experienceFor, levelForXp } from '@/lib/levels';
import { prisma } from '@/lib/prisma';
import { avatarCardSelect, toAvatarCardView } from '../avatar';

export interface ProfileStats {
  cards: number;
  duelsPlayed: number;
  duelsWon: number;
  auctionsWon: number;
  tradesCompleted: number;
}

export interface ProfileShowcaseCard {
  userCardId: string;
  displayTitle: string;
  imageUrl: string | null;
  rarity: string;
  rarityLabel: string;
  atk: number;
  def: number;
  power: number;
}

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
  showcase: ProfileShowcaseCard[];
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
      collection: {
        select: {
          id: true,
          card: {
            select: {
              displayTitle: true,
              imageUrl: true,
              customImageUrl: true,
              wikiTitle: true,
              rarity: true,
              atk: true,
              def: true,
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

  const scored = user.collection.map((row) => ({
    row,
    power: computePower(row.card.atk, row.card.def, row.card.rarity),
  }));
  const experience = experienceFor(
    user.collection.map((row) => row.card),
    user._count.duelsWon,
  );
  const { level, current, needed } = levelForXp(experience);

  const showcase = [...scored]
    .sort((a, b) => b.power - a.power)
    .slice(0, 5)
    .map(({ row, power }) => {
      const art = resolveCardImage({
        wikiTitle: row.card.wikiTitle,
        customImageUrl: row.card.customImageUrl,
        imageUrl: row.card.imageUrl,
      });
      return {
        userCardId: row.id,
        displayTitle: row.card.displayTitle,
        imageUrl: art.url,
        rarity: row.card.rarity,
        rarityLabel: RARITY_LABELS[row.card.rarity],
        atk: row.card.atk,
        def: row.card.def,
        power,
      };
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
        owned: user._count.collection,
        total: catalogueSize,
        percent: catalogueSize > 0 ? Math.round((user._count.collection / catalogueSize) * 100) : 0,
      },
      showcase,
    },
  };
}
