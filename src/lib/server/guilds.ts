/**
 * lib/server/guilds.ts
 * ---------------------------------------------------------------------------
 * Database transactions behind the guild, chat, achievement and leaderboard
 * routes.
 *
 * Membership changes are the critical sections: join/leave run the check and
 * the write in one transaction, so the one-guild-per-user rule (`GuildMember`
 * is unique on `userId`) holds even under double-clicks. Achievement awards
 * run in a *separate*, idempotent transaction afterwards - an award is
 * `upsert` + `createMany(skipDuplicates)`, so a retry can never double-grant,
 * and a failed award never rolls back the membership change that earned it.
 */

import 'server-only';

import { ACHIEVEMENTS } from '@/lib/achievements';
import { resolveCardImage } from '@/lib/artwork-overrides';
import {
  BATTLE_PARTICIPATION_POINTS,
  BATTLE_VICTORY_POINTS,
  GIFT_DAILY_CAP,
  giftDayKey,
  giftPointsForRarity,
  GUILD_CREATE_COST,
  GUILD_MAX_MEMBERS,
  DUEL_WIN_SCORE_POINTS,
  guildScore,
  monthlyPayouts,
  nextLeaderAfterLeave,
  playerScore,
  previousSeasonKey,
  rankPlayers,
  type GuildInput,
} from '@/lib/guilds';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { isTransactionConflict } from './transaction-errors';
import type { AvatarCardView } from '@/lib/avatar';
import { RARITY_LABELS, RARITY_POWER_BONUS, type RarityTier } from '@/lib/scoring';
import { avatarCardSelect, toAvatarCardView } from '../avatar';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';

/** Retry database-only critical sections after conflicts, including insert races. */
async function guildTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(run, { isolationLevel: 'Serializable' });
    } catch (error) {
      const conflict =
        isTransactionConflict(error) ||
        (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002');
      if (!conflict || attempt >= 2) throw error;
    }
  }
}

// ---------------------------------------------------------------------------
// Achievements
// ---------------------------------------------------------------------------

/**
 * Grant achievement codes to users, creating catalogue rows on first use.
 *
 * Idempotent: re-awarding is a no-op thanks to the unique
 * (userId, achievementId) pair and `skipDuplicates`.
 */
export async function awardAchievements(userIds: readonly string[], codes: readonly string[]) {
  if (userIds.length === 0 || codes.length === 0) return;
  const wanted = new Set(codes);
  const defs = ACHIEVEMENTS.filter((entry) => wanted.has(entry.code));
  if (defs.length === 0) return;

  await prisma.$transaction(async (tx) => {
    for (const def of defs) {
      await tx.achievement.upsert({
        where: { code: def.code },
        create: { code: def.code, name: def.name, description: def.description },
        update: { name: def.name, description: def.description },
      });
    }
    const rows = await tx.achievement.findMany({
      where: { code: { in: defs.map((def) => def.code) } },
      select: { id: true },
    });
    await tx.userAchievement.createMany({
      data: userIds.flatMap((userId) => rows.map((row) => ({ userId, achievementId: row.id }))),
      skipDuplicates: true,
    });
  });
}

/** Catalogue with unlock state for one caller (or all locked when signed out). */
export async function getAchievementsFor(userId: string | null) {
  const unlocked =
    userId === null
      ? []
      : await prisma.userAchievement.findMany({
          where: { userId },
          select: { unlockedAt: true, achievement: { select: { code: true } } },
        });
  const byCode = new Map(unlocked.map((entry) => [entry.achievement.code, entry.unlockedAt]));
  return {
    achievements: ACHIEVEMENTS.map((def) => ({
      code: def.code,
      name: def.name,
      description: def.description,
      unlocked: byCode.has(def.code),
      unlockedAt: byCode.get(def.code)?.toISOString() ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Create / join / leave
// ---------------------------------------------------------------------------

export type CreateGuildResult =
  | { kind: 'ok'; guild: { id: string; name: string; tag: string } }
  | { kind: 'already_in_guild' }
  | { kind: 'name_taken' }
  | { kind: 'tag_taken' }
  | { kind: 'insufficient'; required: number };

export async function createGuild(userId: string, input: GuildInput): Promise<CreateGuildResult> {
  const result = await guildTransaction(async (tx) => {
    const existing = await tx.guildMember.findUnique({
      where: { userId },
      select: { guildId: true },
    });
    if (existing) return { kind: 'already_in_guild' } as const;

    const taken = await tx.guild.findUnique({
      where: { name: input.name },
      select: { id: true },
    });
    if (taken) return { kind: 'name_taken' } as const;

    const tagTaken = await tx.guild.findUnique({
      where: { tag: input.tag },
      select: { id: true },
    });
    if (tagTaken) return { kind: 'tag_taken' } as const;

    // Founding fee, atomic with creation: the guard and the debit are one
    // statement, so concurrent foundings cannot both spend the same coins.
    const debited = await tx.user.updateMany({
      where: { id: userId, coins: { gte: GUILD_CREATE_COST } },
      data: { coins: { decrement: GUILD_CREATE_COST } },
    });
    if (debited.count === 0) {
      return { kind: 'insufficient', required: GUILD_CREATE_COST } as const;
    }

    const guild = await tx.guild.create({
      data: {
        name: input.name,
        tag: input.tag,
        description: input.description,
        iconUrl: input.iconUrl,
        emblemConfig: (input.emblemConfig ?? undefined) as unknown as
          Prisma.InputJsonValue | undefined,
        accessType: input.accessType,
        maxMembers: GUILD_MAX_MEMBERS,
        leaderId: userId,
        members: { create: { userId, role: 'LEADER' } },
      },
      select: { id: true, name: true, tag: true },
    });
    return { kind: 'ok', guild } as const;
  });

  if (result.kind === 'ok') {
    await awardAchievements([userId], ['GUILD_FOUNDER', 'GUILD_MEMBER']);
  }
  return result;
}

export type JoinGuildResult =
  | { kind: 'ok'; guild: { id: string; name: string }; memberCount: number }
  | { kind: 'already_in_guild' }
  | { kind: 'not_found' }
  | { kind: 'full'; maxMembers: number }
  | { kind: 'not_open' };

export async function joinGuild(userId: string, guildId: string): Promise<JoinGuildResult> {
  // Serializable predicate reads make count + insert a single capacity
  // decision, including when two distinct users race for the final seat.
  const result = await guildTransaction(async (tx) => {
    const existing = await tx.guildMember.findUnique({
      where: { userId },
      select: { guildId: true },
    });
    if (existing) return { kind: 'already_in_guild' } as const;

    const guild = await tx.guild.findUnique({
      where: { id: guildId },
      select: { id: true, name: true, accessType: true, maxMembers: true },
    });
    if (!guild) return { kind: 'not_found' } as const;
    if (guild.accessType !== 'OPEN') return { kind: 'not_open' } as const;

    const memberCount = await tx.guildMember.count({ where: { guildId } });
    if (memberCount >= guild.maxMembers)
      return { kind: 'full', maxMembers: guild.maxMembers } as const;

    await tx.guildMember.create({
      data: { guildId, userId, role: 'MEMBER' },
    });
    return { kind: 'ok', guild, memberCount: memberCount + 1 } as const;
  });

  if (result.kind === 'ok') {
    const codes = ['GUILD_MEMBER'];
    if (result.memberCount >= 5) {
      // The whole roster becomes veterans together: everyone currently in
      // the guild earns it, not just the joiner who pushed it over five.
      const roster = await prisma.guildMember.findMany({
        where: { guildId },
        select: { userId: true },
      });
      await awardAchievements(
        roster.map((entry) => entry.userId),
        [...codes, 'GUILD_VETERAN'],
      );
    } else {
      await awardAchievements([userId], codes);
    }
  }
  return result;
}

export type LeaveGuildResult =
  { kind: 'ok'; guildDeleted: boolean; newLeaderId: string | null } | { kind: 'not_in_guild' };

export async function leaveGuild(userId: string): Promise<LeaveGuildResult> {
  return guildTransaction(async (tx) => {
    const membership = await tx.guildMember.findUnique({
      where: { userId },
      select: { guildId: true, role: true },
    });
    if (!membership) return { kind: 'not_in_guild' } as const;

    // Wishlist rows belong to the user/guild, not to the membership row, so
    // deleting membership alone leaves an old want visible to guildmates.
    await tx.guildWishlist.deleteMany({ where: { userId, guildId: membership.guildId } });

    const guild = await tx.guild.findUnique({
      where: { id: membership.guildId },
      select: { id: true, leaderId: true },
    });
    if (!guild) {
      // Guild row vanished but the membership survived it (should be
      // impossible with the cascade) - clean up and move on.
      await tx.guildMember.delete({ where: { userId } });
      return { kind: 'ok', guildDeleted: true, newLeaderId: null } as const;
    }

    const others = await tx.guildMember.findMany({
      where: { guildId: guild.id, userId: { not: userId } },
      select: { userId: true, joinedAt: true },
      orderBy: { joinedAt: 'asc' },
    });

    const isLeader = guild.leaderId === userId || membership.role === 'LEADER';

    if (others.length === 0) {
      // Last member out: the guild goes with them (messages cascade).
      await tx.guild.delete({ where: { id: guild.id } });
      return { kind: 'ok', guildDeleted: true, newLeaderId: null } as const;
    }

    if (isLeader) {
      // Command passes to the longest-standing remaining member so the
      // guild is never leaderless while it has members.
      const successor = nextLeaderAfterLeave(others);
      if (successor === null) {
        await tx.guild.delete({ where: { id: guild.id } });
        return { kind: 'ok', guildDeleted: true, newLeaderId: null } as const;
      }
      await tx.guildMember.delete({ where: { userId } });
      await tx.guild.update({
        where: { id: guild.id },
        data: { leaderId: successor },
      });
      await tx.guildMember.update({
        where: { userId: successor },
        data: { role: 'LEADER' },
      });
      return { kind: 'ok', guildDeleted: false, newLeaderId: successor } as const;
    }

    await tx.guildMember.delete({ where: { userId } });
    return { kind: 'ok', guildDeleted: false, newLeaderId: null } as const;
  });
}

// ---------------------------------------------------------------------------
// Browsing
// ---------------------------------------------------------------------------

const BROWSE_LIMIT = 100;

export interface GuildListEntry {
  id: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  leader: string;
  memberCount: number;
  maxMembers: number;
  cardCount: number;
  score: number;
  createdAt: string;
}

interface RankedGuildRow {
  id: string;
  name: string;
  tag: string;
  description: string | null;
  iconUrl: string | null;
  monthlyPoints: number;
  coinsVault: number;
  maxMembers: number;
  leader: string;
  memberCount: bigint;
  cardCount: bigint;
  score: bigint;
  createdAt: Date;
}

/** Aggregate guild scores in Postgres so global rankings do not depend on a recent-guild window. */
async function queryRankedGuilds(search: string, take: number): Promise<RankedGuildRow[]> {
  const rarityBonus = (rarity: string): number => RARITY_POWER_BONUS[rarity as RarityTier] ?? 0;
  return prisma.$queryRaw<RankedGuildRow[]>`
    WITH member_scores AS (
      SELECT
        gm."guildId",
        gm."userId",
        COUNT(uc.id)::bigint AS card_count,
        COALESCE(SUM(c.atk + c.def + CASE c.rarity::text
          WHEN 'COMMON' THEN ${rarityBonus('COMMON')}
          WHEN 'PC' THEN ${rarityBonus('PC')}
          WHEN 'RARE' THEN ${rarityBonus('RARE')}
          WHEN 'SUPER_RARE' THEN ${rarityBonus('SUPER_RARE')}
          WHEN 'ULTRA_RARE' THEN ${rarityBonus('ULTRA_RARE')}
          WHEN 'LEGENDARY' THEN ${rarityBonus('LEGENDARY')}
          ELSE 0
        END), 0)::bigint AS collection_score
      FROM guild_members gm
      LEFT JOIN user_cards uc ON uc."userId" = gm."userId"
      LEFT JOIN cards c ON c.id = uc."cardId"
      GROUP BY gm."guildId", gm."userId"
    ),
    member_totals AS (
      SELECT
        ms."guildId",
        ms."userId",
        ms.card_count,
        ms.collection_score + COUNT(d.id) * ${DUEL_WIN_SCORE_POINTS} AS total_score
      FROM member_scores ms
      LEFT JOIN duels d ON d."winnerId" = ms."userId"
      GROUP BY ms."guildId", ms."userId", ms.card_count, ms.collection_score
    ),
    guild_totals AS (
      SELECT
        g.id,
        COUNT(gm."userId")::bigint AS member_count,
        COALESCE(SUM(mt.card_count), 0)::bigint AS card_count,
        COALESCE(SUM(mt.total_score), 0)::bigint AS score
      FROM guilds g
      LEFT JOIN guild_members gm ON gm."guildId" = g.id
      LEFT JOIN member_totals mt ON mt."guildId" = gm."guildId" AND mt."userId" = gm."userId"
      GROUP BY g.id
    )
    SELECT
      g.id, g.name, g.tag, g.description, g."iconUrl", g."monthlyPoints", g."coinsVault",
      g."maxMembers", leader.username AS leader, gt.member_count AS "memberCount",
      gt.card_count AS "cardCount", gt.score, g."createdAt"
    FROM guild_totals gt
    JOIN guilds g ON g.id = gt.id
    JOIN users leader ON leader.id = g."leaderId"
    WHERE (${search} = '' OR g.name ILIKE '%' || ${search} || '%')
    ORDER BY gt.score DESC, gt.member_count DESC, g.name ASC
    LIMIT ${take}
  `;
}

/** Return the globally highest-ranked guilds without transferring member collections to the app. */
export async function listGuilds(search: string): Promise<{ guilds: GuildListEntry[] }> {
  const rows = await queryRankedGuilds(search, BROWSE_LIMIT);
  return {
    guilds: rows.map((row) => ({
      id: row.id,
      name: row.name,
      tag: row.tag,
      description: row.description,
      iconUrl: row.iconUrl,
      monthlyPoints: row.monthlyPoints,
      coinsVault: row.coinsVault,
      leader: row.leader,
      memberCount: Number(row.memberCount),
      maxMembers: row.maxMembers ?? GUILD_MAX_MEMBERS,
      cardCount: Number(row.cardCount),
      score: Number(row.score),
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export interface GuildRosterEntry {
  userId: string;
  username: string;
  role: string;
  joinedAt: string;
  cardCount: number;
  duelsWon: number;
  score: number;
}

export interface MyGuild {
  id: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  leaderId: string;
  role: string;
  memberCount: number;
  cardCount: number;
  score: number;
  roster: GuildRosterEntry[];
}

/** The caller's guild with a scored roster, or null when guildless. */
export async function getMyGuild(userId: string): Promise<{ guild: MyGuild | null }> {
  const membership = await prisma.guildMember.findUnique({
    where: { userId },
    select: { role: true, guildId: true },
  });
  if (!membership) return { guild: null };

  const guild = await prisma.guild.findUnique({
    where: { id: membership.guildId },
    include: {
      members: {
        include: {
          user: {
            select: {
              id: true,
              username: true,
              _count: { select: { collection: true, duelsWon: true } },
              collection: { select: { card: { select: { atk: true, def: true, rarity: true } } } },
            },
          },
        },
        orderBy: { joinedAt: 'asc' },
      },
    },
  });
  if (!guild) return { guild: null };

  const roster: GuildRosterEntry[] = guild.members.map((entry) => ({
    userId: entry.user.id,
    username: entry.user.username,
    role: entry.role,
    joinedAt: entry.joinedAt.toISOString(),
    cardCount: entry.user._count.collection,
    duelsWon: entry.user._count.duelsWon,
    score: playerScore(
      entry.user.collection.map((copy) => copy.card),
      entry.user._count.duelsWon,
    ),
  }));

  return {
    guild: {
      id: guild.id,
      name: guild.name,
      description: guild.description,
      iconUrl: guild.iconUrl,
      leaderId: guild.leaderId,
      role: membership.role,
      memberCount: roster.length,
      cardCount: roster.reduce((sum, entry) => sum + entry.cardCount, 0),
      score: guildScore(roster.map((entry) => entry.score)),
      roster,
    },
  };
}

// ---------------------------------------------------------------------------
// Vault, wishlist, gifting, monthly board
// ---------------------------------------------------------------------------

export type DonateResult =
  | { kind: 'ok'; guildId: string; donated: number; coins: number; vault: number }
  | { kind: 'not_found' }
  | { kind: 'not_member' }
  | { kind: 'bad_amount' }
  | { kind: 'insufficient' };

/**
 * Deposit coins into the common vault. Atomic deduct + credit with the
 * same `coins >= amount` guard as pack purchases, so concurrent donations
 * cannot both spend the same coins.
 */
export async function donateToVault(userId: string, amount: number): Promise<DonateResult> {
  if (!Number.isInteger(amount) || amount < 1) return { kind: 'bad_amount' } as const;
  return prisma.$transaction(async (tx) => {
    const membership = await tx.guildMember.findUnique({
      where: { userId },
      select: { guildId: true },
    });
    if (!membership) return { kind: 'not_member' } as const;

    const debited = await tx.user.updateMany({
      where: { id: userId, coins: { gte: amount } },
      data: { coins: { decrement: amount } },
    });
    if (debited.count === 0) return { kind: 'insufficient' } as const;

    const guild = await tx.guild.update({
      where: { id: membership.guildId },
      data: { coinsVault: { increment: amount } },
      select: { id: true, coinsVault: true },
    });
    const after = await tx.user.findUnique({ where: { id: userId }, select: { coins: true } });
    return {
      kind: 'ok',
      guildId: guild.id,
      donated: amount,
      coins: after?.coins ?? 0,
      vault: guild.coinsVault,
    } as const;
  });
}

export type WishlistResult =
  | { kind: 'ok'; cardId: string; displayTitle: string }
  | { kind: 'not_member' }
  | { kind: 'unknown_card' };

/**
 * Showcase one hunted card: upserts the member's single wishlist row, so
 * setting a new target replaces the old one rather than stacking.
 */
export async function setWishlist(userId: string, cardId: string): Promise<WishlistResult> {
  return prisma.$transaction(async (tx) => {
    const membership = await tx.guildMember.findUnique({
      where: { userId },
      select: { guildId: true },
    });
    if (!membership) return { kind: 'not_member' } as const;

    const card = await tx.card.findUnique({
      where: { id: cardId },
      select: { id: true, displayTitle: true },
    });
    if (!card) return { kind: 'unknown_card' } as const;

    await tx.guildWishlist.upsert({
      where: { guildId_userId: { guildId: membership.guildId, userId } },
      create: { guildId: membership.guildId, userId, cardId },
      update: { cardId },
    });
    return { kind: 'ok', cardId: card.id, displayTitle: card.displayTitle } as const;
  });
}

export type GiftResult =
  | {
      kind: 'ok';
      userCardId: string;
      cardId: string;
      displayTitle: string;
      points: number;
      receiverId: string;
    }
  | { kind: 'not_member' }
  | { kind: 'not_owned' }
  | { kind: 'not_duplicate' }
  | { kind: 'favorited' }
  | { kind: 'locked' }
  | { kind: 'no_wishlist' }
  | { kind: 'not_wanted' }
  | { kind: 'self_gift' }
  | { kind: 'capped' };

/**
 * Gift an owned, unlocked duplicate to a guildmate's wishlist want.
 *
 * One transaction: ownership + lock checks, the daily-cap roll (stale
 * `lastGiftDay` reads as zero - no cron), the copy transfer, and rarity
 * points to both the guild and the giver. The receiver keeps no choice in
 * the matter - a gift is a gift - but only one copy lands per day.
 */
export async function giftWishlistCard(
  giverId: string,
  userCardId: string,
  now: number = Date.now(),
): Promise<GiftResult> {
  // Serialize the daily receipt count, spare-copy count and transfer. A
  // concurrent gift must re-read after the first one commits.
  return guildTransaction(async (tx) => {
    await lockUserCardRows(tx, [userCardId]);
    const giverMembership = await tx.guildMember.findUnique({
      where: { userId: giverId },
      select: { guildId: true },
    });
    if (!giverMembership) return { kind: 'not_member' } as const;

    const copy = await tx.userCard.findUnique({
      where: { id: userCardId },
      select: {
        id: true,
        userId: true,
        inAuction: true,
        isFavorite: true,
        card: { select: { id: true, displayTitle: true, rarity: true } },
      },
    });
    if (!copy || copy.userId !== giverId) return { kind: 'not_owned' } as const;
    if (copy.isFavorite) return { kind: 'favorited' } as const;
    if (copy.inAuction) return { kind: 'locked' } as const;
    if (await hasBattleLockedCopy(tx, [userCardId])) return { kind: 'locked' } as const;
    const live = await tx.auction.findFirst({
      where: { userCardId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (live) return { kind: 'locked' } as const;
    const pendingTrade = await tx.tradeCard.findFirst({
      where: { userCardId, trade: { status: 'PENDING' } },
      select: { id: true },
    });
    if (pendingTrade) return { kind: 'locked' } as const;

    // A gift is a spare, never the binder's last copy of the article.
    const spareCount = await tx.userCard.count({
      where: { userId: giverId, cardId: copy.card.id },
    });
    if (spareCount < 2) return { kind: 'not_duplicate' } as const;

    // Somebody in this guild must want exactly this article.
    const want = await tx.guildWishlist.findFirst({
      where: { guildId: giverMembership.guildId, cardId: copy.card.id },
      select: { userId: true },
    });
    if (!want) return { kind: 'not_wanted' } as const;
    if (want.userId === giverId) return { kind: 'self_gift' } as const;

    const receiver = await tx.guildMember.findUnique({
      where: { userId: want.userId },
      select: { guildId: true, cardsReceivedToday: true, lastGiftDay: true },
    });
    if (!receiver || receiver.guildId !== giverMembership.guildId) {
      return { kind: 'no_wishlist' } as const;
    }

    const today = giftDayKey(now);
    const received = receiver.lastGiftDay === today ? receiver.cardsReceivedToday : 0;
    if (received >= GIFT_DAILY_CAP) return { kind: 'capped' } as const;

    const points = giftPointsForRarity(copy.card.rarity);

    await tx.userCard.update({ where: { id: userCardId }, data: { userId: want.userId } });
    await tx.guildMember.update({
      where: { userId: want.userId },
      data: {
        cardsReceivedToday: received + 1,
        lastGiftDay: today,
      },
    });
    await tx.guildMember.update({
      where: { userId: giverId },
      data: { monthlyPointsContributed: { increment: points } },
    });
    await tx.guild.update({
      where: { id: giverMembership.guildId },
      data: { monthlyPoints: { increment: points } },
    });

    return {
      kind: 'ok',
      userCardId,
      cardId: copy.card.id,
      displayTitle: copy.card.displayTitle,
      points,
      receiverId: want.userId,
    } as const;
  });
}

/**
 * Credit monthly points for battle participation. Called from battle
 * resolution (never the hot path's critical section): winners take the
 * victory purse, everyone else the participation purse. Guildless players
 * are a silent no-op - battles are not guild-gated.
 */
export async function awardBattlePoints(
  userId: string,
  won: boolean,
): Promise<{ guildId: string | null; points: number }> {
  const points = won ? BATTLE_VICTORY_POINTS : BATTLE_PARTICIPATION_POINTS;
  const membership = await prisma.guildMember.findUnique({
    where: { userId },
    select: { guildId: true },
  });
  if (!membership) return { guildId: null, points: 0 };
  await prisma.$transaction([
    prisma.guildMember.update({
      where: { userId },
      data: { monthlyPointsContributed: { increment: points } },
    }),
    prisma.guild.update({
      where: { id: membership.guildId },
      data: { monthlyPoints: { increment: points } },
    }),
  ]);
  return { guildId: membership.guildId, points };
}

export interface GuildDetailView {
  id: string;
  name: string;
  tag: string;
  description: string | null;
  iconUrl: string | null;
  emblemConfig: Record<string, unknown> | null;
  accessType: string;
  maxMembers: number;
  memberCount: number;
  monthlyPoints: number;
  coinsVault: number;
  leaderId: string;
  myRole: string | null;
  roster: Array<{
    userId: string;
    username: string;
    role: string;
    monthlyPointsContributed: number;
  }>;
  wishlist: Array<{
    userId: string;
    username: string;
    cardId: string;
    displayTitle: string;
    rarity: string;
    rarityLabel: string;
    imageUrl: string | null;
    updatedAt: string;
  }>;
}

/** Full hub view: roster, vault, points and every showcased want. */
export async function getGuildDetail(
  guildId: string,
  viewerId: string | null,
): Promise<{ guild: GuildDetailView } | { error: 'not_found' }> {
  const guild = await prisma.guild.findUnique({
    where: { id: guildId },
    select: {
      id: true,
      name: true,
      tag: true,
      description: true,
      iconUrl: true,
      emblemConfig: true,
      accessType: true,
      maxMembers: true,
      monthlyPoints: true,
      coinsVault: true,
      leaderId: true,
      members: {
        select: {
          userId: true,
          role: true,
          monthlyPointsContributed: true,
          user: { select: { username: true } },
        },
        orderBy: { joinedAt: 'asc' },
      },
      wishlist: {
        select: {
          userId: true,
          updatedAt: true,
          user: { select: { username: true } },
          card: {
            select: {
              id: true,
              displayTitle: true,
              rarity: true,
              imageUrl: true,
              customImageUrl: true,
              wikiTitle: true,
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      },
    },
  });
  if (!guild) return { error: 'not_found' };

  return {
    guild: {
      id: guild.id,
      name: guild.name,
      tag: guild.tag,
      description: guild.description,
      iconUrl: guild.iconUrl,
      emblemConfig: (guild.emblemConfig as Record<string, unknown> | null) ?? null,
      accessType: guild.accessType,
      maxMembers: guild.maxMembers,
      memberCount: guild.members.length,
      monthlyPoints: guild.monthlyPoints,
      coinsVault: guild.coinsVault,
      leaderId: guild.leaderId,
      myRole: viewerId
        ? (guild.members.find((entry) => entry.userId === viewerId)?.role ?? null)
        : null,
      roster: guild.members.map((entry) => ({
        userId: entry.userId,
        username: entry.user.username,
        role: entry.role,
        monthlyPointsContributed: entry.monthlyPointsContributed,
      })),
      wishlist: guild.wishlist.map((entry) => ({
        userId: entry.userId,
        username: entry.user.username,
        cardId: entry.card.id,
        displayTitle: entry.card.displayTitle,
        rarity: entry.card.rarity,
        rarityLabel: RARITY_LABELS[entry.card.rarity],
        imageUrl: resolveCardImage({
          wikiTitle: entry.card.wikiTitle,
          customImageUrl: entry.card.customImageUrl,
          imageUrl: entry.card.imageUrl,
        }).url,
        updatedAt: entry.updatedAt.toISOString(),
      })),
    },
  };
}

export interface MonthlyResetResult {
  month: string;
  payouts: Array<{ guildId: string; name: string; place: number; coins: number }>;
  guildsZeroed: number;
}

/**
 * Settle one month: pay the top guilds' vaults from the payout schedule,
 * zero every board, and record the season. Idempotent per month - a retried
 * cron finds its season row and reports it instead of paying twice. Only
 * months fully in the past settle (`month` defaults to last month); the live
 * month never zeroes early.
 */
export async function runMonthlyReset(
  now: number = Date.now(),
): Promise<MonthlyResetResult & { alreadySettled: boolean }> {
  const month = previousSeasonKey(now);
  return guildTransaction(async (tx) => {
    // Read the idempotency marker and the board in the same serializable
    // transaction as payouts/reset. Guild activity racing this snapshot must
    // serialize before or after the season boundary, never disappear between
    // the board read and the zeroing writes.
    const existing = await tx.guildSeason.findUnique({
      where: { month },
      select: { id: true, payouts: true },
    });
    if (existing) {
      return {
        month,
        payouts: (existing.payouts as MonthlyResetResult['payouts']) ?? [],
        guildsZeroed: 0,
        alreadySettled: true,
      };
    }

    const board = await tx.guild.findMany({
      select: { id: true, name: true, monthlyPoints: true },
    });
    const payouts = monthlyPayouts(
      board.map((row) => ({ guildId: row.id, monthlyPoints: row.monthlyPoints })),
    ).map((entry) => ({
      ...entry,
      name: board.find((row) => row.id === entry.guildId)?.name ?? '?',
    }));

    for (const payout of payouts) {
      await tx.guild.update({
        where: { id: payout.guildId },
        data: { coinsVault: { increment: payout.coins } },
      });
    }
    await tx.guild.updateMany({ data: { monthlyPoints: 0 } });
    await tx.guildMember.updateMany({ data: { monthlyPointsContributed: 0 } });
    await tx.guildSeason.create({
      data: {
        month,
        payouts: JSON.parse(JSON.stringify(payouts)) as unknown as object,
      },
    });
    return { month, payouts, guildsZeroed: board.length, alreadySettled: false };
  });
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

const MESSAGE_LIMIT = 50;

export interface GuildChatMessage {
  id: string;
  content: string;
  createdAt: string;
  author: { id: string; username: string };
}

async function isMember(userId: string, guildId: string): Promise<boolean> {
  const row = await prisma.guildMember.findUnique({
    where: { userId },
    select: { guildId: true },
  });
  return row?.guildId === guildId;
}

/**
 * Latest messages, oldest-first for direct rendering. `before` pages
 * backwards: messages strictly older than the cursor. Non-members get null
 * (the route maps that to 403) - guild chat is never public.
 */
export async function getGuildMessages(
  userId: string,
  guildId: string,
  before?: Date,
): Promise<{ messages: GuildChatMessage[] } | null> {
  if (!(await isMember(userId, guildId))) return null;
  const rows = await prisma.guildMessage.findMany({
    where: { guildId, ...(before ? { createdAt: { lt: before } } : {}) },
    include: { author: { select: { id: true, username: true } } },
    orderBy: { createdAt: 'desc' },
    take: MESSAGE_LIMIT,
  });
  return {
    messages: [...rows].reverse().map((row) => ({
      id: row.id,
      content: row.content,
      createdAt: row.createdAt.toISOString(),
      author: row.author,
    })),
  };
}

export type PostMessageResult =
  { kind: 'ok'; message: GuildChatMessage } | { kind: 'not_in_guild' };

export async function postGuildMessage(
  userId: string,
  guildId: string,
  content: string,
): Promise<PostMessageResult> {
  if (!(await isMember(userId, guildId))) return { kind: 'not_in_guild' };
  const row = await prisma.guildMessage.create({
    data: { guildId, authorId: userId, content },
    include: { author: { select: { id: true, username: true } } },
  });
  await awardAchievements([userId], ['GUILD_VOICE']);
  return {
    kind: 'ok',
    message: {
      id: row.id,
      content: row.content,
      createdAt: row.createdAt.toISOString(),
      author: row.author,
    },
  };
}

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

const LEADERBOARD_SIZE = 20;
/**
 * Candidate bound per dimension: the top 200 collectors plus the top 200
 * duelists are merged, scored and sliced to 20. A player outside both
 * top-200s cannot mathematically crack the top 20 unless 200+ players share
 * the exact same card count *and* duel total - at which point the board is a
 * tie flatland anyway.
 */
const LEADERBOARD_CANDIDATES = 200;

export interface LeaderboardPlayer {
  userId: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  cardCount: number;
  duelsWon: number;
  score: number;
  achievements: string[];
}

export interface LeaderboardGuild {
  guildId: string;
  name: string;
  memberCount: number;
  cardCount: number;
  score: number;
}

export async function getLeaderboard(): Promise<{
  players: LeaderboardPlayer[];
  guilds: LeaderboardGuild[];
}> {
  const [byCards, byDuels] = await Promise.all([
    prisma.user.findMany({
      select: {
        id: true,
        username: true,
        avatar: true,
        avatarCardId: true,
        avatarFocalX: true,
        avatarFocalY: true,
        avatarCard: { select: avatarCardSelect },
        collection: { select: { card: { select: { atk: true, def: true, rarity: true } } } },
        _count: { select: { collection: true, duelsWon: true } },
        achievements: { select: { achievement: { select: { code: true } } } },
      },
      orderBy: { collection: { _count: 'desc' } },
      take: LEADERBOARD_CANDIDATES,
    }),
    prisma.user.findMany({
      select: {
        id: true,
        username: true,
        avatar: true,
        avatarCardId: true,
        avatarFocalX: true,
        avatarFocalY: true,
        avatarCard: { select: avatarCardSelect },
        collection: { select: { card: { select: { atk: true, def: true, rarity: true } } } },
        _count: { select: { collection: true, duelsWon: true } },
        achievements: { select: { achievement: { select: { code: true } } } },
      },
      orderBy: { duelsWon: { _count: 'desc' } },
      take: LEADERBOARD_CANDIDATES,
    }),
  ]);

  const merged = new Map<string, (typeof byCards)[number]>();
  for (const row of [...byCards, ...byDuels]) merged.set(row.id, row);

  const players = rankPlayers(
    [...merged.values()].map((row) => ({
      userId: row.id,
      username: row.username,
      cardCount: row._count.collection,
      duelsWon: row._count.duelsWon,
      score: playerScore(
        row.collection.map((copy) => copy.card),
        row._count.duelsWon,
      ),
    })),
  ).slice(0, LEADERBOARD_SIZE);

  const withAchievements = new Map(
    [...merged.values()].map((row) => [
      row.id,
      row.achievements.map((entry) => entry.achievement.code),
    ]),
  );
  const avatarById = new Map([...merged.values()].map((row) => [row.id, row.avatar]));
  const avatarCardById = new Map(
    [...merged.values()].map((row) => [row.id, toAvatarCardView(row)]),
  );

  const guilds = (await queryRankedGuilds('', LEADERBOARD_SIZE)).map((row) => ({
    guildId: row.id,
    name: row.name,
    memberCount: Number(row.memberCount),
    cardCount: Number(row.cardCount),
    score: Number(row.score),
  }));

  return {
    players: players.map((entry) => ({
      ...entry,
      avatar: avatarById.get(entry.userId) ?? null,
      avatarCard: avatarCardById.get(entry.userId) ?? null,
      achievements: withAchievements.get(entry.userId) ?? [],
    })),
    guilds,
  };
}
