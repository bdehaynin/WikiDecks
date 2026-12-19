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

import { weeklyGuildContributions } from './guild-weekly';
import { recordGuildActivity } from './guild-activity';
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
  guildWeek,
  DUEL_WIN_SCORE_POINTS,
  monthlyPayouts,
  previousSeasonKey,
  type GuildInput,
} from '@/lib/guilds';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { isTransactionConflict } from './transaction-errors';
import { isRunByGame } from '@/lib/house';
import type { AvatarCardView } from '@/lib/avatar';
import { RARITY_LABELS, RARITY_POWER_BONUS } from '@/lib/scoring';
import { avatarCardSelect, toAvatarCardView } from '../avatar';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';
import { SCORED_GROUP_ROOMS_SQL, SCORED_WIKI_BATTLE_SQL } from './battle-record';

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
    await tx.guildInvitation.deleteMany({ where: { inviteeId: userId } });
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
    if (
      guild.accessType !== 'OPEN' &&
      !(await tx.guildInvitation.findUnique({
        where: { guildId_inviteeId: { guildId, inviteeId: userId } },
      }))
    )
      return { kind: 'not_open' } as const;

    const memberCount = await tx.guildMember.count({ where: { guildId } });
    if (memberCount >= guild.maxMembers)
      return { kind: 'full', maxMembers: guild.maxMembers } as const;

    await tx.guildMember.create({
      data: { guildId, userId, role: 'MEMBER' },
    });
    await tx.guildMessage.create({
      data: { guildId, authorId: userId, content: 'Joined the guild. Say hello!' },
    });
    await tx.guildInvitation.deleteMany({ where: { inviteeId: userId } });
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
  | { kind: 'ok'; guildDeleted: boolean; newLeaderId: string | null }
  | { kind: 'not_in_guild' }
  | { kind: 'transfer_required' };

export async function leaveGuild(userId: string): Promise<LeaveGuildResult> {
  return guildTransaction(async (tx) => {
    const membership = await tx.guildMember.findUnique({
      where: { userId },
      select: { guildId: true, role: true },
    });
    if (!membership) return { kind: 'not_in_guild' } as const;

    const guild = await tx.guild.findUnique({
      where: { id: membership.guildId },
      select: { id: true, leaderId: true, isHouse: true },
    });
    if (!guild) {
      // Guild row vanished but the membership survived it (should be
      // impossible with the cascade) - clean up and move on.
      await tx.guildMember.delete({ where: { userId } });
      return { kind: 'ok', guildDeleted: true, newLeaderId: null } as const;
    }

    const roster = await tx.guildMember.findMany({
      where: { guildId: guild.id, userId: { not: userId } },
      select: { userId: true, joinedAt: true, user: { select: { isBot: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    // Players run by the game sit in guilds as plain members. They never
    // count as someone to hand the guild to, so a leader left alone with
    // them can still leave.
    const others = roster.filter((entry) => entry.user?.isBot !== true);

    const isLeader = guild.leaderId === userId || membership.role === 'LEADER';

    if (others.length === 0 && !guild.isHouse) {
      // Last player out: the guild goes with them (messages and the seats of
      // players run by the game cascade). The game's starter guild stays
      // open for the next newcomer.
      await tx.guild.delete({ where: { id: guild.id } });
      return { kind: 'ok', guildDeleted: true, newLeaderId: null } as const;
    }

    if (isLeader) return { kind: 'transfer_required' } as const;

    // Wishlist rows belong to the user/guild, not to the membership row, so
    // deleting membership alone leaves an old want visible to guildmates.
    await tx.guildWishlist.deleteMany({ where: { userId, guildId: membership.guildId } });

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
  /** Members who are real players; the rest of the seats are run by the game. */
  playerCount: number;
  maxMembers: number;
  cardCount: number;
  score: number;
  createdAt: string;
  /** Starter guild run by the game (shown with a "run by the game" label). */
  isHouse: boolean;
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
  isHouse: boolean;
  leader: string;
  memberCount: bigint;
  playerCount: bigint;
  cardCount: bigint;
  score: bigint;
  createdAt: Date;
}

/** Aggregate guild scores in Postgres so global rankings do not depend on a recent-guild window. */
async function queryRankedGuilds(
  search: string,
  take: number,
  includeStarter: boolean,
): Promise<RankedGuildRow[]> {
  const week = guildWeek();
  return prisma.$queryRaw<RankedGuildRow[]>`
    WITH roster AS (
      SELECT gm."guildId", COUNT(DISTINCT gm."userId")::bigint AS member_count,
        COUNT(DISTINCT gm."userId") FILTER (WHERE NOT u."isBot")::bigint AS player_count,
        COUNT(uc.id)::bigint AS card_count
      FROM guild_members gm JOIN users u ON u.id = gm."userId"
      LEFT JOIN user_cards uc ON uc."userId" = gm."userId"
      GROUP BY gm."guildId"
    ), weekly AS (
      SELECT a."guildId", SUM(a.points)::bigint AS score
      FROM guild_activities a JOIN users u ON u.id = a."userId" AND NOT u."guildScoringDisabled"
      WHERE a."createdAt" >= ${week.start} AND a."createdAt" < ${week.end}
      GROUP BY a."guildId"
    ), guild_totals AS (
      SELECT g.id, COALESCE(r.member_count, 0)::bigint AS member_count,
        COALESCE(r.player_count, 0)::bigint AS player_count,
        COALESCE(r.card_count, 0)::bigint AS card_count, COALESCE(w.score, 0)::bigint AS score
      FROM guilds g LEFT JOIN roster r ON r."guildId" = g.id LEFT JOIN weekly w ON w."guildId" = g.id
    )
    SELECT g.id, g.name, g.tag, g.description, g."iconUrl", g."monthlyPoints", g."coinsVault",
      g."maxMembers", g."isHouse", leader.username AS leader, gt.member_count AS "memberCount",
      gt.player_count AS "playerCount", gt.card_count AS "cardCount", gt.score, g."createdAt"
    FROM guild_totals gt JOIN guilds g ON g.id = gt.id JOIN users leader ON leader.id = g."leaderId"
    WHERE (${search} = '' OR g.name ILIKE '%' || ${search} || '%')
      AND (${includeStarter} OR NOT g."isHouse")
    ORDER BY gt.score DESC, g.id ASC LIMIT ${take}
  `;
}

/** Return the globally highest-ranked guilds without transferring member collections to the app. */
export async function listGuilds(search: string): Promise<{ guilds: GuildListEntry[] }> {
  // Browsing lists the game's starter guild too (labelled); boards do not.
  const rows = await queryRankedGuilds(search, BROWSE_LIMIT, true);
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
      playerCount: Number(row.playerCount),
      maxMembers: row.maxMembers ?? GUILD_MAX_MEMBERS,
      cardCount: Number(row.cardCount),
      score: Number(row.score),
      createdAt: row.createdAt.toISOString(),
      isHouse: row.isHouse,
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
  /** A game-run player: it reads no messages and can't lead the guild. */
  isBot?: boolean;
}

export interface MyGuild {
  id: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  leaderId: string;
  role: string;
  memberCount: number;
  /** Members who are real players (not run by the game). */
  playerCount: number;
  cardCount: number;
  score: number;
  roster: GuildRosterEntry[];
  /** Starter guild run by the game. */
  isHouse: boolean;
}

/**
 * Wins in the 1v1 modes that came after legacy duels (tactical duels, then the
 * wiki battles on /battle today), per user. `_count.duelsWon` only sees the
 * legacy `duels` table, so the roster adds these on top - same wins as the
 * Hall of Fame (`battle-record.ts`).
 */
async function newerDuelWins(userIds: string[]): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Array<{ userId: string; won: bigint }>>`
    SELECT won."userId", COUNT(*)::bigint AS won
    FROM (
      SELECT "winnerId" AS "userId" FROM tactical_duels WHERE "winnerId" = ANY(${userIds})
      UNION ALL
      SELECT state->>'winnerId' FROM wiki_battles
      WHERE ${SCORED_WIKI_BATTLE_SQL} AND state->>'winnerId' = ANY(${userIds})
    ) AS won
    GROUP BY won."userId"
  `;
  return new Map(rows.map((row) => [row.userId, Number(row.won)]));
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
              isBot: true,
              _count: { select: { collection: true, duelsWon: true } },
            },
          },
        },
        orderBy: { joinedAt: 'asc' },
      },
    },
  });
  if (!guild) return { guild: null };

  const [weekly, newerWins] = await Promise.all([
    weeklyGuildContributions(guild.id),
    newerDuelWins(guild.members.map((entry) => entry.user.id)),
  ]);
  const roster: GuildRosterEntry[] = guild.members.map((entry) => ({
    userId: entry.user.id,
    username: entry.user.username,
    role: entry.role,
    joinedAt: entry.joinedAt.toISOString(),
    cardCount: entry.user._count.collection,
    duelsWon: entry.user._count.duelsWon + (newerWins.get(entry.user.id) ?? 0),
    score: weekly
      .filter((w) => w.userId === entry.user.id)
      .reduce((total, w) => total + w._sum.points, 0),
    isBot: entry.user.isBot,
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
      playerCount: guild.members.filter((entry) => entry.user.isBot !== true).length,
      cardCount: roster.reduce((sum, entry) => sum + entry.cardCount, 0),
      score: weekly.reduce((total, w) => total + w._sum.points, 0),
      roster,
      isHouse: guild.isHouse === true,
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
  | { kind: 'starter_guild' }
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
      select: { guildId: true, guild: { select: { isHouse: true } } },
    });
    if (!membership) return { kind: 'not_member' } as const;
    // The game's starter guild takes no player coins: its vault has no owner.
    if (membership.guild.isHouse) return { kind: 'starter_guild' } as const;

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
  return guildTransaction(async (tx) => {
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
  wishlistId?: string,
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
    // Favorites stay in the binder, as in trades: the hub never offers them,
    // so only a hand-made request can reach this.
    if (copy.inAuction || copy.isFavorite) return { kind: 'locked' } as const;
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
      where: {
        guildId: giverMembership.guildId,
        cardId: copy.card.id,
        userId: { not: giverId },
        ...(wishlistId ? { id: wishlistId } : {}),
      },
      select: { id: true, userId: true },
    });
    if (!want) return { kind: 'not_wanted' } as const;
    if (want.userId === giverId) return { kind: 'self_gift' } as const;

    const receiver = await tx.guildMember.findUnique({
      where: { userId: want.userId },
      select: {
        guildId: true,
        cardsReceivedToday: true,
        lastGiftDay: true,
        user: { select: { username: true } },
      },
    });
    if (!receiver || receiver.guildId !== giverMembership.guildId) {
      return { kind: 'no_wishlist' } as const;
    }

    const today = giftDayKey(now);
    const received = receiver.lastGiftDay === today ? receiver.cardsReceivedToday : 0;
    if (
      received >= GIFT_DAILY_CAP ||
      (await tx.guildGiftReceipt.findUnique({
        where: { userId_day: { userId: want.userId, day: today } },
      }))
    )
      return { kind: 'capped' } as const;
    const receipt = await tx.guildGiftReceipt.create({ data: { userId: want.userId, day: today } });

    const points = giftPointsForRarity(copy.card.rarity);

    await tx.userCard.update({ where: { id: userCardId }, data: { userId: want.userId } });
    // The request is fulfilled: left in place, guildmates would keep sending
    // the same card, one a day, to someone who already has it.
    await tx.guildWishlist.delete({ where: { id: want.id } });
    await tx.guildMember.update({
      where: { userId: want.userId },
      data: {
        cardsReceivedToday: received + 1,
        lastGiftDay: today,
      },
    });

    await recordGuildActivity(tx, giverId, `gift:${receipt.id}`, 'GIFT', points, new Date(now));
    await tx.guildMessage.create({
      data: {
        guildId: giverMembership.guildId,
        authorId: giverId,
        content: `Gave “${copy.card.displayTitle}” to ${receiver.user.username} (+${points} influence).`,
      },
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
  /** Starter guild run by the game. */
  isHouse: boolean;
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
      isHouse: true,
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
      isHouse: guild.isHouse === true,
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

    // The game's starter guild never takes a season payout.
    const board = await tx.guild.findMany({
      where: { isHouse: false },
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
  /** `runByGame`: the game's own guide or one of its players, labelled as such. */
  author: { id: string; username: string; runByGame: boolean };
}

const chatAuthorSelect = { select: { id: true, username: true, isBot: true } } as const;

function chatAuthor(author: { id: string; username: string; isBot: boolean }) {
  return { id: author.id, username: author.username, runByGame: isRunByGame(author) };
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
    include: { author: chatAuthorSelect },
    orderBy: { createdAt: 'desc' },
    take: MESSAGE_LIMIT,
  });
  return {
    messages: [...rows].reverse().map((row) => ({
      id: row.id,
      content: row.content,
      createdAt: row.createdAt.toISOString(),
      author: chatAuthor(row.author),
    })),
  };
}

export type PostMessageResult =
  | { kind: 'ok'; message: GuildChatMessage }
  | { kind: 'not_in_guild' }
  | { kind: 'rate_limited' };

/** At most this many messages per player in CHAT_BURST_WINDOW_MS, to stop floods. */
export const CHAT_BURST_LIMIT = 5;
export const CHAT_BURST_WINDOW_MS = 10_000;

export async function postGuildMessage(
  userId: string,
  guildId: string,
  content: string,
): Promise<PostMessageResult> {
  const row = await guildTransaction(async (tx) => {
    const member = await tx.guildMember.findUnique({
      where: { userId },
      select: { guildId: true },
    });
    if (member?.guildId !== guildId) return null;
    const recent = await tx.guildMessage.count({
      where: { authorId: userId, createdAt: { gte: new Date(Date.now() - CHAT_BURST_WINDOW_MS) } },
    });
    if (recent >= CHAT_BURST_LIMIT) return 'rate_limited' as const;
    return tx.guildMessage.create({
      data: { guildId, authorId: userId, content },
      include: { author: chatAuthorSelect },
    });
  });
  if (!row) return { kind: 'not_in_guild' };
  if (row === 'rate_limited') return { kind: 'rate_limited' };
  await awardAchievements([userId], ['GUILD_VOICE']);
  return {
    kind: 'ok',
    message: {
      id: row.id,
      content: row.content,
      createdAt: row.createdAt.toISOString(),
      author: chatAuthor(row.author),
    },
  };
}

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

const LEADERBOARD_SIZE = 20;
/** How long a computed board is reused: rankings move slowly, the query is a full scan. */
export const LEADERBOARD_CACHE_MS = 60_000;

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

interface RankedPlayerRow {
  id: string;
  username: string;
  cardCount: bigint;
  duelsWon: bigint;
  score: bigint;
}

/**
 * Ranks every player in one aggregate: collection power (ATK + DEF + rarity
 * bonus per copy, as `collectionValue`) plus `DUEL_WIN_SCORE_POINTS` per duel
 * won (legacy, tactical, scored wiki battles and group battle wins, see
 * `battle-record.ts`). Only the top rows leave the database.
 */
async function queryRankedPlayers(take: number): Promise<RankedPlayerRow[]> {
  const rarities = Object.keys(RARITY_POWER_BONUS);
  const bonuses = Object.values(RARITY_POWER_BONUS);
  return prisma.$queryRaw<RankedPlayerRow[]>`
    WITH power AS (
      SELECT uc."userId", COUNT(*)::bigint AS card_count,
        SUM(c.atk + c.def + b.bonus)::bigint AS collection
      FROM user_cards uc
      JOIN cards c ON c.id = uc."cardId"
      JOIN unnest(${rarities}::text[], ${bonuses}::int[]) AS b(rarity, bonus)
        ON b.rarity = c.rarity::text
      GROUP BY uc."userId"
    ), wins AS (
      SELECT "userId", COUNT(*)::bigint AS duels_won
      FROM (
        SELECT "winnerId" AS "userId" FROM duels WHERE "winnerId" IS NOT NULL
        UNION ALL
        SELECT "winnerId" AS "userId" FROM tactical_duels WHERE "winnerId" IS NOT NULL
        UNION ALL
        SELECT state->>'winnerId' AS "userId" FROM wiki_battles WHERE ${SCORED_WIKI_BATTLE_SQL}
        UNION ALL
        SELECT m."userId" FROM room_members m
        JOIN (${SCORED_GROUP_ROOMS_SQL}) rooms ON rooms."roomId" = m."roomId"
        WHERE m.score = rooms.top
      ) won
      GROUP BY "userId"
    )
    SELECT u.id, u.username,
      COALESCE(p.card_count, 0)::bigint AS "cardCount",
      COALESCE(w.duels_won, 0)::bigint AS "duelsWon",
      (COALESCE(p.collection, 0) + COALESCE(w.duels_won, 0) * ${DUEL_WIN_SCORE_POINTS})::bigint
        AS score
    FROM users u
    LEFT JOIN power p ON p."userId" = u.id
    LEFT JOIN wins w ON w."userId" = u.id
    WHERE NOT u."isHouse" AND NOT u."isBot"
    ORDER BY score DESC, "cardCount" DESC, u.username ASC
    LIMIT ${take}
  `;
}

type Leaderboard = { players: LeaderboardPlayer[]; guilds: LeaderboardGuild[] };
let cachedBoard: { at: number; board: Promise<Leaderboard> } | null = null;

/** Drops the cached board (tests, or after a known large change). */
export function clearLeaderboardCache(): void {
  cachedBoard = null;
}

/**
 * The all-time player board and weekly guild board, reused for
 * `LEADERBOARD_CACHE_MS`. Concurrent callers share one in-flight query, and a
 * failed query is not cached.
 */
export function getLeaderboard(now: number = Date.now()): Promise<Leaderboard> {
  if (cachedBoard && now - cachedBoard.at < LEADERBOARD_CACHE_MS) return cachedBoard.board;
  const board = computeLeaderboard();
  const entry = { at: now, board };
  cachedBoard = entry;
  board.catch(() => {
    if (cachedBoard === entry) cachedBoard = null;
  });
  return board;
}

async function computeLeaderboard(): Promise<Leaderboard> {
  const [ranked, guildRows] = await Promise.all([
    queryRankedPlayers(LEADERBOARD_SIZE),
    queryRankedGuilds('', LEADERBOARD_SIZE, false),
  ]);
  const details = await prisma.user.findMany({
    where: { id: { in: ranked.map((row) => row.id) } },
    select: {
      id: true,
      avatar: true,
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarCard: { select: avatarCardSelect },
      achievements: { select: { achievement: { select: { code: true } } } },
    },
  });
  const byId = new Map(details.map((row) => [row.id, row]));

  const players = ranked.map((row) => {
    const detail = byId.get(row.id);
    return {
      userId: row.id,
      username: row.username,
      cardCount: Number(row.cardCount),
      duelsWon: Number(row.duelsWon),
      score: Number(row.score),
      avatar: detail?.avatar ?? null,
      avatarCard: detail ? toAvatarCardView(detail) : null,
      achievements: detail?.achievements.map((entry) => entry.achievement.code) ?? [],
    };
  });

  const guilds = guildRows.map((row) => ({
    guildId: row.id,
    name: row.name,
    memberCount: Number(row.memberCount),
    cardCount: Number(row.cardCount),
    score: Number(row.score),
  }));

  return { players, guilds };
}
