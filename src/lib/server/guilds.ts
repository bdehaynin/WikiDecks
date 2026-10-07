/**
 * lib/server/guilds.ts
 * ---------------------------------------------------------------------------
 * Database transactions behind the guild, chat, achievement and leaderboard
 * routes.
 *
 * Membership changes are the critical sections: join/leave run the check and
 * the write in one transaction, so the one-guild-per-user rule (`GuildMember`
 * is unique on `userId`) holds even under double-clicks. Achievement awards
 * run in a *separate*, idempotent transaction afterwards — an award is
 * `upsert` + `createMany(skipDuplicates)`, so a retry can never double-grant,
 * and a failed award never rolls back the membership change that earned it.
 */

import 'server-only';

import { ACHIEVEMENTS } from '@/lib/achievements';
import {
  guildScore,
  nextLeaderAfterLeave,
  playerScore,
  rankGuilds,
  rankPlayers,
} from '@/lib/guilds';
import { prisma } from '@/lib/prisma';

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
  | { kind: 'ok'; guild: { id: string; name: string } }
  | { kind: 'already_in_guild' }
  | { kind: 'name_taken' };

export async function createGuild(
  userId: string,
  input: { name: string; description: string | null; iconUrl: string | null },
): Promise<CreateGuildResult> {
  const result = await prisma.$transaction(async (tx) => {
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

    const guild = await tx.guild.create({
      data: {
        name: input.name,
        description: input.description,
        iconUrl: input.iconUrl,
        leaderId: userId,
        members: { create: { userId, role: 'LEADER' } },
      },
      select: { id: true, name: true },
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
  | { kind: 'not_found' };

export async function joinGuild(userId: string, guildId: string): Promise<JoinGuildResult> {
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.guildMember.findUnique({
      where: { userId },
      select: { guildId: true },
    });
    if (existing) return { kind: 'already_in_guild' } as const;

    const guild = await tx.guild.findUnique({
      where: { id: guildId },
      select: { id: true, name: true },
    });
    if (!guild) return { kind: 'not_found' } as const;

    await tx.guildMember.create({
      data: { guildId, userId, role: 'MEMBER' },
    });
    const memberCount = await tx.guildMember.count({ where: { guildId } });
    return { kind: 'ok', guild, memberCount } as const;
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
  return prisma.$transaction(async (tx) => {
    const membership = await tx.guildMember.findUnique({
      where: { userId },
      select: { guildId: true, role: true },
    });
    if (!membership) return { kind: 'not_in_guild' } as const;

    const guild = await tx.guild.findUnique({
      where: { id: membership.guildId },
      select: { id: true, leaderId: true },
    });
    if (!guild) {
      // Guild row vanished but the membership survived it (should be
      // impossible with the cascade) — clean up and move on.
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
  cardCount: number;
  score: number;
  createdAt: string;
}

/**
 * All guilds, ranked by total member score.
 *
 * Scores are computed in JS from fetched collections (card power has no SQL
 * equivalent), so the browse window is capped at 100 guilds — documented,
 * and plenty until the game needs real pagination.
 */
export async function listGuilds(search: string): Promise<{ guilds: GuildListEntry[] }> {
  const rows = await prisma.guild.findMany({
    where: search ? { name: { contains: search, mode: 'insensitive' } } : {},
    include: {
      leader: { select: { username: true } },
      _count: { select: { members: true } },
      members: {
        select: {
          user: {
            select: {
              _count: { select: { collection: true, duelsWon: true } },
              collection: { select: { card: { select: { atk: true, def: true, rarity: true } } } },
            },
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: BROWSE_LIMIT,
  });

  const ranked = rankGuilds(
    rows.map((row) => {
      const memberScores = row.members.map((entry) =>
        playerScore(
          entry.user.collection.map((copy) => copy.card),
          entry.user._count.duelsWon,
        ),
      );
      const cardCount = row.members.reduce((sum, entry) => sum + entry.user._count.collection, 0);
      return {
        guildId: row.id,
        name: row.name,
        memberCount: row._count.members,
        cardCount,
        score: guildScore(memberScores),
      };
    }),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));

  return {
    guilds: ranked.map((entry) => {
      const row = byId.get(entry.guildId);
      return {
        id: entry.guildId,
        name: entry.name,
        description: row?.description ?? null,
        iconUrl: row?.iconUrl ?? null,
        leader: row?.leader.username ?? '?',
        memberCount: entry.memberCount,
        cardCount: entry.cardCount,
        score: entry.score,
        createdAt: row?.createdAt.toISOString() ?? new Date(0).toISOString(),
      };
    }),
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
 * (the route maps that to 403) — guild chat is never public.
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
 * the exact same card count *and* duel total — at which point the board is a
 * tie flatland anyway.
 */
const LEADERBOARD_CANDIDATES = 200;

export interface LeaderboardPlayer {
  userId: string;
  username: string;
  avatar: string | null;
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

  const guildRows = await prisma.guild.findMany({
    select: {
      id: true,
      name: true,
      _count: { select: { members: true } },
      members: {
        select: {
          user: {
            select: {
              _count: { select: { collection: true, duelsWon: true } },
              collection: { select: { card: { select: { atk: true, def: true, rarity: true } } } },
            },
          },
        },
      },
    },
    take: BROWSE_LIMIT,
  });

  const guilds = rankGuilds(
    guildRows.map((row) => {
      const scores = row.members.map((entry) =>
        playerScore(
          entry.user.collection.map((copy) => copy.card),
          entry.user._count.duelsWon,
        ),
      );
      return {
        guildId: row.id,
        name: row.name,
        memberCount: row._count.members,
        cardCount: row.members.reduce((sum, entry) => sum + entry.user._count.collection, 0),
        score: guildScore(scores),
      };
    }),
  ).slice(0, LEADERBOARD_SIZE);

  return {
    players: players.map((entry) => ({
      ...entry,
      avatar: avatarById.get(entry.userId) ?? null,
      achievements: withAchievements.get(entry.userId) ?? [],
    })),
    guilds,
  };
}
