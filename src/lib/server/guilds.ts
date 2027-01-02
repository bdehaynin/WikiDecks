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

import { catalogueRowIds } from './achievement-rows';
import { suspendedWhere } from './suspended-now';
import { weeklyGuildContributions } from './guild-weekly';
import { recordGuildActivity } from './guild-activity';
import { coinReason } from '@/lib/coin-ledger';
import { ACHIEVEMENTS } from '@/lib/achievements';
import { resolveCardImage } from '@/lib/artwork-overrides';
import {
  GIFT_DAILY_CAP,
  giftDayKey,
  giftPointsForRarity,
  GUILD_CREATE_COST,
  GUILD_MAX_MEMBERS,
  guildWeek,
  DUEL_WIN_SCORE_POINTS,
  WEEKLY_REWARD_MIN_PLAYERS,
  type GuildInput,
} from '@/lib/guilds';
import { Prisma } from '@/generated/prisma/client';
import { likeLiteral } from '@/lib/search-text';
import { sameUsername } from '@/lib/username';
import { prisma } from '@/lib/prisma';
import { ownedCardCounts } from './page-counts';
import { retryOnConflict } from './transaction-errors';
import { isRunByGame } from '@/lib/house';
import type { AvatarCardView } from '@/lib/avatar';
import { RARITY_LABELS, RARITY_POWER_BONUS } from '@/lib/scoring';
import { isActivePlayer } from '@/lib/leaderboard-hints';
import { seasonBounds, seasonKey, seasonLabel } from '@/lib/battle-rating';
import { avatarCardSelect, toAvatarCardView } from '../avatar';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';
import { cachedBoard } from './board-cache';
import { friendIds } from './friends-feed';
import { friendUserSelect } from './social';
import { keepReachedChests } from './guild-chest';
import { withRelated } from './with-related';

/** Retry database-only critical sections after conflicts, including insert races. */
async function guildTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return retryOnConflict(() => prisma.$transaction(run, { isolationLevel: 'Serializable' }), {
    uniqueRace: true,
  });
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
    const ids = await catalogueRowIds(tx, defs);
    // A whole guild can be rewarded at once, just after the join that earned it. A member who
    // deletes their account at that moment must not take everyone else's achievement, or the join
    // itself, down with them: keep the accounts that are there, and hold them until the end.
    const present =
      userIds.length === 1
        ? [...userIds]
        : (
            await tx.$queryRaw<Array<{ id: string }>>`
              SELECT id FROM users WHERE id = ANY(${[...userIds]}::text[])
              ORDER BY id FOR KEY SHARE
            `
          ).map((row) => row.id);
    await tx.userAchievement.createMany({
      data: present.flatMap((userId) => ids.map((achievementId) => ({ userId, achievementId }))),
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

    // "KNOWLEDGE SEEKERS" must not pass for "Knowledge Seekers".
    const taken = await tx.guild.findFirst({
      where: { name: sameUsername(input.name) },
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
      data: { coins: { decrement: GUILD_CREATE_COST }, coinReason: coinReason('guild_founded') },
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

    await keepReachedChests(tx, guildId);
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

    await keepReachedChests(tx, membership.guildId);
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
  /** The viewer's friends in it, by name. */
  friends?: string[];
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
  /** Only these guilds. */
  ids: string[] | null = null,
): Promise<RankedGuildRow[]> {
  const week = guildWeek();
  return prisma.$queryRaw<RankedGuildRow[]>`
    WITH weekly AS (
      SELECT a."guildId", SUM(a.points)::bigint AS score
      FROM guild_activities a JOIN users u ON u.id = a."userId" AND NOT u."guildScoringDisabled"
      WHERE a."createdAt" >= ${week.start} AND a."createdAt" < ${week.end}
      GROUP BY a."guildId"
    ), top AS (
      SELECT g.id, COALESCE(w.score, 0)::bigint AS score
      FROM guilds g LEFT JOIN weekly w ON w."guildId" = g.id
      WHERE (${search} = '' OR g.name ILIKE ${`%${likeLiteral(search)}%`})
        AND (${includeStarter} OR NOT g."isHouse")
        ${ids ? Prisma.sql`AND g.id = ANY(${ids})` : Prisma.empty}
      ORDER BY (g."isHouse" AND ${search} = '') DESC, score DESC, g.id ASC LIMIT ${take}
    )
    -- Members and their cards are counted for the guilds shown, not for every guild.
    SELECT g.id, g.name, g.tag, g.description, g."iconUrl", g."monthlyPoints", g."coinsVault",
      g."maxMembers", g."isHouse", leader.username AS leader, r.member_count AS "memberCount",
      r.player_count AS "playerCount", r.card_count AS "cardCount", top.score, g."createdAt"
    FROM top JOIN guilds g ON g.id = top.id JOIN users leader ON leader.id = g."leaderId"
    CROSS JOIN LATERAL (
      SELECT COUNT(*)::bigint AS member_count,
        COUNT(*) FILTER (WHERE NOT u."isBot")::bigint AS player_count,
        COALESCE(SUM((
          SELECT COUNT(*) FROM user_cards uc WHERE uc."userId" = gm."userId"
        )), 0)::bigint AS card_count
      FROM guild_members gm JOIN users u ON u.id = gm."userId"
      WHERE gm."guildId" = g.id
    ) r
    -- Browsing opens on the starter guild: anyone can join it and it is never empty.
    ORDER BY (g."isHouse" AND ${search} = '') DESC, top.score DESC, g.id ASC
  `;
}

/** The guilds the player's friends are in, with those friends' names. */
async function friendsInGuilds(userId: string): Promise<Map<string, string[]>> {
  const friends = await friendIds(userId);
  const seats =
    friends.length === 0
      ? []
      : await prisma.guildMember.findMany({
          where: { userId: { in: friends }, user: { isBot: false } },
          select: { guildId: true, user: { select: { username: true } } },
          orderBy: { joinedAt: 'asc' },
        });
  const names = new Map<string, string[]>();
  for (const seat of withRelated(seats, 'user')) {
    names.set(seat.guildId, [...(names.get(seat.guildId) ?? []), seat.user.username]);
  }
  return names;
}

/**
 * Return the globally highest-ranked guilds without transferring member collections to the app.
 * For a signed-in player, those their friends are in come first: a guild a friend just founded
 * has no score yet, and would be at the very end.
 */
export async function listGuilds(
  search: string,
  userId: string | null = null,
): Promise<{ guilds: GuildListEntry[] }> {
  // Browsing lists the game's starter guild too (labelled); boards do not.
  const read = () => queryRankedGuilds(search, BROWSE_LIMIT, true);
  // Without a search the list is the same for everyone and adds up every guild's week.
  const ranked = search ? read() : cachedBoard('guild-list', Date.now(), 10_000, read);
  // Awaited below: a failure meanwhile must not stop the server.
  ranked.catch(() => undefined);
  const friends = userId ? await friendsInGuilds(userId) : new Map<string, string[]>();
  const withFriends =
    friends.size === 0 || search
      ? []
      : await queryRankedGuilds('', BROWSE_LIMIT, true, [...friends.keys()]);
  const count = (row: RankedGuildRow) => friends.get(row.id)?.length ?? 0;
  const first = withFriends.sort((a, b) => count(b) - count(a));
  const firstIds = new Set(first.map((row) => row.id));
  const rows = [...first, ...(await ranked).filter((row) => !firstIds.has(row.id))];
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
      ...(friends.has(row.id) ? { friends: friends.get(row.id) } : {}),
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
  avatar: string | null;
  avatarCard: AvatarCardView | null;
}

export interface MyGuild {
  id: string;
  name: string;
  /** Short guild tag, 3-4 letters or digits. */
  tag: string;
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
 * Wins per user in the 1v1 battles, the same as the Hall of Fame counts
 * (`battle-record.ts`).
 */
async function duelWins(userIds: string[]): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Array<{ userId: string; won: bigint }>>`
    SELECT "scoredWinnerId" AS "userId", COUNT(*)::bigint AS won
    FROM wiki_battles
    WHERE "scoredWinnerId" = ANY(${userIds})
    GROUP BY "scoredWinnerId"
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
              avatar: true,
              avatarCardId: true,
              avatarFocalX: true,
              avatarFocalY: true,
              avatarFrame: true,
              avatarCard: { select: avatarCardSelect },
            },
          },
        },
        orderBy: { joinedAt: 'asc' },
      },
    },
  });
  if (!guild) return { guild: null };

  const members = withRelated(guild.members, 'user');
  const memberIds = members.map((entry) => entry.user.id);
  const [weekly, wins, cardCounts] = await Promise.all([
    weeklyGuildContributions(guild.id),
    duelWins(memberIds),
    ownedCardCounts(memberIds),
  ]);
  const roster: GuildRosterEntry[] = members.map((entry) => ({
    userId: entry.user.id,
    username: entry.user.username,
    role: entry.role,
    joinedAt: entry.joinedAt.toISOString(),
    cardCount: cardCounts.get(entry.user.id) ?? 0,
    duelsWon: wins.get(entry.user.id) ?? 0,
    score: weekly
      .filter((w) => w.userId === entry.user.id)
      .reduce((total, w) => total + w._sum.points, 0),
    isBot: entry.user.isBot,
    avatar: entry.user.avatar,
    avatarCard: toAvatarCardView(entry.user),
  }));

  return {
    guild: {
      id: guild.id,
      name: guild.name,
      tag: guild.tag,
      description: guild.description,
      iconUrl: guild.iconUrl,
      leaderId: guild.leaderId,
      role: membership.role,
      memberCount: roster.length,
      playerCount: members.filter((entry) => entry.user.isBot !== true).length,
      cardCount: roster.reduce((sum, entry) => sum + entry.cardCount, 0),
      score: weekly.reduce((total, w) => total + w._sum.points, 0),
      roster,
      isHouse: guild.isHouse === true,
    },
  };
}

// ---------------------------------------------------------------------------
// Wishlist and gifting
// ---------------------------------------------------------------------------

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
        user: { select: { showcaseCards: true } },
        card: { select: { id: true, displayTitle: true, rarity: true } },
      },
    });
    if (!copy || copy.userId !== giverId) return { kind: 'not_owned' } as const;
    // Favorites stay in the binder, as in trades: the hub never offers them,
    // so only a hand-made request can reach this.
    if (copy.inAuction || copy.isFavorite) return { kind: 'locked' } as const;
    // It would leave a hole in the profile's showcase.
    if (copy.user.showcaseCards.includes(userCardId)) return { kind: 'locked' } as const;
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

    // Two members passing one card back and forth would score every day, so a
    // gift only scores when the receiver did not have the card yet.
    const alreadyOwned = await tx.userCard.count({
      where: { userId: want.userId, cardId: copy.card.id },
    });
    const points = alreadyOwned > 0 ? 0 : giftPointsForRarity(copy.card.rarity);

    // Tags are the giver's own labels: they stay behind.
    await tx.userCard.update({
      where: { id: userCardId },
      data: { userId: want.userId, tags: [] },
    });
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
        content: `Gave “${copy.card.displayTitle}” to ${receiver.user.username}${points > 0 ? ` (+${points} points)` : ''}.`,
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
    avatar: string | null;
    avatarCard: AvatarCardView | null;
    runByGame: boolean;
    /** A friend of the viewer. */
    friend: boolean;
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

/**
 * Full hub view: roster, vault, points and every showcased want. From outside the guild, the
 * members with a private profile are counted but not named.
 */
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
          user: { select: { ...friendUserSelect, profilePublic: true, isBot: true } },
        },
        orderBy: { joinedAt: 'asc' },
      },
      wishlist: {
        select: {
          userId: true,
          updatedAt: true,
          user: { select: { username: true, profilePublic: true } },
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
  const myRole = viewerId
    ? (guild.members.find((entry) => entry.userId === viewerId)?.role ?? null)
    : null;
  // Outside the guild, a private player's wanted card stays as private as their wishlist.
  const wishes = withRelated(guild.wishlist, 'user').filter(
    (entry) => myRole !== null || entry.user.profilePublic,
  );
  const members = withRelated(guild.members, 'user');
  const friends = new Set(viewerId ? await friendIds(viewerId) : []);
  const named = members.filter(
    (entry) => myRole !== null || entry.user.profilePublic || friends.has(entry.userId),
  );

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
      memberCount: members.length,
      monthlyPoints: guild.monthlyPoints,
      coinsVault: guild.coinsVault,
      leaderId: guild.leaderId,
      isHouse: guild.isHouse === true,
      myRole,
      roster: named.map((entry) => ({
        userId: entry.userId,
        username: entry.user.username,
        role: entry.role,
        monthlyPointsContributed: entry.monthlyPointsContributed,
        avatar: entry.user.avatar,
        avatarCard: toAvatarCardView(entry.user),
        runByGame: isRunByGame(entry.user),
        friend: friends.has(entry.userId),
      })),
      wishlist: wishes.map((entry) => ({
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
    where: {
      guildId,
      ...(before ? { createdAt: { lt: before } } : {}),
      // Someone you blocked goes quiet for you, also in a shared guild.
      author: { blocksReceived: { none: { blockerId: userId } } },
    },
    include: { author: chatAuthorSelect },
    orderBy: { createdAt: 'desc' },
    take: MESSAGE_LIMIT,
  });
  return {
    messages: withRelated(rows, 'author')
      .reverse()
      .map((row) => ({
        id: row.id,
        content: row.content,
        createdAt: row.createdAt.toISOString(),
        author: chatAuthor(row.author),
      })),
  };
}

export type PostMessageResult =
  { kind: 'ok'; message: GuildChatMessage } | { kind: 'not_in_guild' } | { kind: 'rate_limited' };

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

/** Rows on each leaderboard board before the viewer's and friends' rows. */
export const LEADERBOARD_SIZE = 20;
/** Inactive players shown apart as Legends. */
const LEGENDS_SIZE = 10;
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
  /** False once the player has not visited for `HALL_OF_FAME_ACTIVE_DAYS` (a Legend). */
  active: boolean;
}

export interface LeaderboardGuild {
  guildId: string;
  name: string;
  memberCount: number;
  /** Members who are real players (the weekly reward needs `WEEKLY_REWARD_MIN_PLAYERS`). */
  playerCount: number;
  cardCount: number;
  score: number;
}

/**
 * The Hall of Fame has two periods:
 * - `season`: power of the cards added this UTC month, so everyone starts
 *   level on the 1st (the default view);
 * - `all`: the all-time score, every card owned plus a bounty per win.
 */
export type FamePeriod = 'season' | 'all';

export interface HallOfFamePlayer extends LeaderboardPlayer {
  /** Rank among active players; null for Legends. */
  rank: number | null;
  /** A private profile, to anyone but the player and their friends: the counts stay blank. */
  hidden?: true;
}

export interface HallOfFame {
  period: FamePeriod;
  /** The current season, as a `YYYY-MM` key and a label ("December 2026"). */
  season: string;
  seasonLabel: string;
  /** When the season board resets; null for the all-time board. */
  endsAt: string | null;
  /** Top active players, then the viewer's and friends' rows further down. */
  players: HallOfFamePlayer[];
  legends: HallOfFamePlayer[];
  me: { rank: number; score: number; total: number } | null;
  /** Active players ranked. */
  total: number;
}

interface RankedPlayerRow {
  id: string;
  username: string;
  cardCount: bigint;
  duelsWon: bigint;
  score: bigint;
  lastSeen: Date | null;
}

/**
 * Ranks every player in one aggregate. All time: collection power (ATK + DEF
 * + rarity bonus per copy, as `collectionValue`) plus `DUEL_WIN_SCORE_POINTS`
 * per battle won (see `battle-record.ts`). A season: the power of the cards acquired inside
 * `range` only, no win bounty. Accounts with nothing to rank are left out.
 */
async function queryRankedPlayers(range: { start: Date; end: Date } | null) {
  // A CASE, not a join on a list of bonuses: comparing the rarity as text for
  // every copy took 10 seconds at 20,000 players, against 3.
  const bonus = Prisma.sql`CASE c.rarity ${Prisma.join(
    Object.entries(RARITY_POWER_BONUS).map(
      ([rarity, points]) => Prisma.sql`WHEN ${rarity}::"Rarity" THEN ${points}::int`,
    ),
    ' ',
  )} END`;
  const seasonal = range !== null;
  const from = range?.start ?? new Date(0);
  const to = range?.end ?? new Date(0);
  return prisma.$queryRaw<RankedPlayerRow[]>`
    WITH power AS (
      SELECT uc."userId", COUNT(*)::bigint AS card_count,
        SUM(c.atk + c.def + ${bonus})::bigint AS collection
      FROM user_cards uc
      -- Bots own most copies and never rank: leave their cards unread.
      JOIN users owner ON owner.id = uc."userId" AND NOT owner."isHouse" AND NOT owner."isBot"
      JOIN cards c ON c.id = uc."cardId"
      WHERE NOT ${seasonal} OR (uc."acquiredAt" >= ${from} AND uc."acquiredAt" < ${to})
      GROUP BY uc."userId"
    ), wins AS (
      SELECT "scoredWinnerId" AS "userId", COUNT(*)::bigint AS duels_won
      FROM wiki_battles
      WHERE "scoredWinnerId" IS NOT NULL AND NOT ${seasonal}
      GROUP BY "scoredWinnerId"
    )
    SELECT u.id, u.username,
      COALESCE(u."lastSeenAt", u."createdAt") AS "lastSeen",
      COALESCE(p.card_count, 0)::bigint AS "cardCount",
      COALESCE(w.duels_won, 0)::bigint AS "duelsWon",
      (COALESCE(p.collection, 0) + COALESCE(w.duels_won, 0) * ${DUEL_WIN_SCORE_POINTS})::bigint
        AS score
    FROM users u
    LEFT JOIN power p ON p."userId" = u.id
    LEFT JOIN wins w ON w."userId" = u.id
    WHERE NOT u."isHouse" AND NOT u."isBot"
      -- An account with no card and no win has nothing to rank.
      AND (COALESCE(p.card_count, 0) > 0 OR COALESCE(w.duels_won, 0) > 0)
    ORDER BY score DESC, "cardCount" DESC, u.username ASC
  `;
}

interface FameRanking {
  /** Active players in rank order. */
  active: RankedPlayerRow[];
  /** Players gone for `HALL_OF_FAME_ACTIVE_DAYS`, in score order. */
  legends: RankedPlayerRow[];
}

function fameRanking(period: FamePeriod, season: string, now: number): Promise<FameRanking> {
  const key = period === 'all' ? 'fame:all' : `fame:${season}`;
  return cachedBoard(key, now, LEADERBOARD_CACHE_MS, async () => {
    const rows = await queryRankedPlayers(period === 'all' ? null : seasonBounds(season));
    return {
      active: rows.filter((row) => isActivePlayer(row.lastSeen, now)),
      legends: rows.filter((row) => !isActivePlayer(row.lastSeen, now)),
    };
  });
}

/**
 * The Hall of Fame for `period`: the top active players, the viewer's own row
 * and the rows of `includeUserIds` (friends) wherever they stand, and the
 * best Legends. The full ranking is cached; only the shown rows load details.
 */
export async function getHallOfFame(
  viewerId: string | null,
  period: FamePeriod,
  includeUserIds: readonly string[] = [],
  now: number = Date.now(),
): Promise<HallOfFame> {
  const season = seasonKey(new Date(now));
  const ranking = await fameRanking(period, season, now);
  const wanted = new Set(includeUserIds);
  if (viewerId) wanted.add(viewerId);

  const shown = ranking.active.flatMap((row, index) =>
    index < LEADERBOARD_SIZE || wanted.has(row.id) ? [{ row, rank: index + 1 }] : [],
  );
  const legends = ranking.legends.slice(0, LEGENDS_SIZE);
  const mineIndex = viewerId ? ranking.active.findIndex((row) => row.id === viewerId) : -1;
  const mine = mineIndex >= 0 ? ranking.active[mineIndex] : undefined;

  const details = await prisma.user.findMany({
    where: { id: { in: [...shown.map(({ row }) => row.id), ...legends.map((row) => row.id)] } },
    select: {
      id: true,
      profilePublic: true,
      avatar: true,
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarFrame: true,
      avatarCard: { select: avatarCardSelect },
      achievements: { select: { achievement: { select: { code: true } } } },
    },
  });
  const byId = new Map(details.map((row) => [row.id, row]));
  const toPlayer = (row: RankedPlayerRow, rank: number | null): HallOfFamePlayer => {
    const detail = byId.get(row.id);
    const hidden = detail?.profilePublic === false && !wanted.has(row.id);
    return {
      ...(hidden ? { hidden: true as const } : {}),
      rank,
      userId: row.id,
      username: row.username,
      cardCount: hidden ? 0 : Number(row.cardCount),
      duelsWon: hidden ? 0 : Number(row.duelsWon),
      score: Number(row.score),
      avatar: detail?.avatar ?? null,
      avatarCard: detail ? toAvatarCardView(detail) : null,
      achievements: hidden
        ? []
        : (detail?.achievements.map((entry) => entry.achievement.code) ?? []),
      active: rank !== null,
    };
  };

  return {
    period,
    season,
    seasonLabel: seasonLabel(season),
    endsAt: period === 'season' ? seasonBounds(season).end.toISOString() : null,
    players: shown.map(({ row, rank }) => toPlayer(row, rank)),
    legends: legends.map((row) => toPlayer(row, null)),
    me: mine
      ? { rank: mineIndex + 1, score: Number(mine.score), total: ranking.active.length }
      : null,
    total: ranking.active.length,
  };
}

/**
 * This week's guild board: only guilds with at least
 * `WEEKLY_REWARD_MIN_PLAYERS` real players, since only they can win the
 * weekly reward. Starter guilds run by the game stay out. Cached like the
 * other shared boards.
 */
export function getGuildBoard(now: number = Date.now()): Promise<LeaderboardGuild[]> {
  return cachedBoard('guilds', now, LEADERBOARD_CACHE_MS, async () => {
    const rows = await queryRankedGuilds('', BROWSE_LIMIT, false);
    return rows
      .filter((row) => Number(row.playerCount) >= WEEKLY_REWARD_MIN_PLAYERS)
      .slice(0, LEADERBOARD_SIZE)
      .map((row) => ({
        guildId: row.id,
        name: row.name,
        memberCount: Number(row.memberCount),
        playerCount: Number(row.playerCount),
        cardCount: Number(row.cardCount),
        score: Number(row.score),
      }));
  });
}

/**
 * A guild belongs to its leader's account row. When that player goes for good,
 * it is handed to the player who has been in it longest; with no other player
 * it is left as it is.
 */
export async function handOverGuilds(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const led = await tx.guild.findMany({ where: { leaderId: userId }, select: { id: true } });
  for (const guild of led) {
    const heir = await tx.guildMember.findFirst({
      where: {
        guildId: guild.id,
        userId: { not: userId },
        user: { isBot: false, NOT: suspendedWhere(new Date()) },
      },
      orderBy: { joinedAt: 'asc' },
      select: { userId: true },
    });
    if (!heir) continue;
    await tx.guildMember.updateMany({ where: { userId }, data: { role: 'MEMBER' } });
    await tx.guildMember.update({ where: { userId: heir.userId }, data: { role: 'LEADER' } });
    await tx.guild.update({ where: { id: guild.id }, data: { leaderId: heir.userId } });
  }
}
