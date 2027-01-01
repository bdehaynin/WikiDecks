import 'server-only';
import { withRelated } from './with-related';
import { sameUsername } from '@/lib/username';
import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import {
  giftDayKey,
  GUILD_DESCRIPTION_MAX_LENGTH,
  GUILD_NAME_RESERVED_MESSAGE,
  GUILD_OFFENSIVE_MESSAGE,
  guildNameReserved,
} from '@/lib/guilds';
import { weeklyGuildBoard, weeklyGuildContributions } from './guild-weekly';
import { hasBattleLockedCopy } from './battle-copy-lock';
import { retryOnConflict } from './transaction-errors';
import { guildChest, keepReachedChests } from './guild-chest';
import { CHEST_TIERS } from '@/lib/guild-chest';
import { copiesToGive } from '@/lib/guild-gift';
import { hasOffensiveWord } from '@/lib/offensive-words';
import { visibleText } from '@/lib/visible-text';

export class GuildActionError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export interface GuildEvent {
  id: string;
  kind: 'BATTLE' | 'AUCTION' | 'GIFT' | 'CHEST';
  /** Guild points for BATTLE / AUCTION / GIFT, WikiCoins for CHEST. */
  amount: number;
  /** CHEST only: the chest that was opened. */
  chest?: string;
  createdAt: Date;
  author: { id: string; username: string; isBot: boolean };
}

const EVENT_LIMIT = 20;
const SCORED_KINDS = new Set(['BATTLE', 'AUCTION', 'GIFT']);

/** What members did for the guild lately: wins, sales, gifts and chests opened. */
export async function guildEvents(guildId: string): Promise<GuildEvent[]> {
  const [scored, chests] = await Promise.all([
    prisma.guildActivity.findMany({
      where: { guildId, points: { gt: 0 } },
      orderBy: { createdAt: 'desc' },
      take: EVENT_LIMIT,
      select: { id: true, userId: true, kind: true, points: true, createdAt: true },
    }),
    prisma.guildChestClaim.findMany({
      where: { guildId },
      orderBy: { createdAt: 'desc' },
      take: EVENT_LIMIT,
      select: { id: true, userId: true, tier: true, coins: true, createdAt: true },
    }),
  ]);
  const userIds = [...new Set([...scored, ...chests].map((row) => row.userId))];
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, username: true, isBot: true },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  function author(id: string) {
    return byId.get(id) ?? { id, username: 'Former member', isBot: false };
  }
  const events: GuildEvent[] = [];
  for (const row of scored) {
    if (!SCORED_KINDS.has(row.kind)) continue;
    events.push({
      id: row.id,
      kind: row.kind as GuildEvent['kind'],
      amount: row.points,
      createdAt: row.createdAt,
      author: author(row.userId),
    });
  }
  for (const row of chests) {
    events.push({
      id: row.id,
      kind: 'CHEST',
      amount: row.coins,
      chest: CHEST_TIERS.find((tier) => tier.tier === row.tier)?.name ?? 'Guild chest',
      createdAt: row.createdAt,
      author: author(row.userId),
    });
  }
  events.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return events.slice(0, EVENT_LIMIT);
}

export async function guildHub(userId: string) {
  const membershipRead = prisma.guildMember.findUnique({ where: { userId } });
  const invitationsRead = prisma.guildInvitation.findMany({
    where: { inviteeId: userId },
    include: { guild: { select: { name: true } } },
  });
  const [membership, invitations, board] = await Promise.all([
    membershipRead,
    invitationsRead,
    weeklyGuildBoard(),
  ]);
  if (!membership) return { invitations, board, home: null };
  const guildId = membership.guildId;
  const wishes = await prisma.guildWishlist.findMany({
    where: { guildId },
    include: {
      card: {
        select: {
          id: true,
          displayTitle: true,
          rarity: true,
          wikiTitle: true,
          imageUrl: true,
          customImageUrl: true,
          isSensitive: true,
          snippet: true,
          categories: true,
        },
      },
      user: { select: { username: true } },
    },
  });
  const [owner, copies, activity, lifetime, weekly, friends, receipts, chest] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { showcaseCards: true } }),
    prisma.userCard.findMany({
      where: { userId, cardId: { in: wishes.map((w) => w.cardId) } },
      select: {
        id: true,
        cardId: true,
        inAuction: true,
        isFavorite: true,
        isShiny: true,
        tradeCards: { where: { trade: { status: 'PENDING' } }, select: { id: true } },
      },
    }),
    guildEvents(guildId),
    prisma.guildActivity.aggregate({ where: { guildId, kind: 'GIFT' }, _sum: { points: true } }),
    weeklyGuildContributions(guildId),
    prisma.friendship.findMany({
      where: {
        status: 'ACCEPTED',
        OR: [{ requesterId: userId }, { addresseeId: userId }],
        // Players run by the game never answer an invitation.
        requester: { isBot: false },
        addressee: { isBot: false },
      },
      include: {
        requester: { select: { id: true, username: true } },
        addressee: { select: { id: true, username: true } },
      },
    }),
    prisma.guildGiftReceipt.findMany({
      where: { day: giftDayKey(), userId: { in: wishes.map((w) => w.userId) } },
      select: { userId: true },
    }),
    guildChest(guildId, userId),
  ]);
  const friendIds = friends.map((friend) =>
    friend.requesterId === userId ? friend.addresseeId : friend.requesterId,
  );
  const [members, guildFriends, pendingInvites] = await Promise.all([
    prisma.guildMember.findMany({
      where: { guildId },
      include: { user: { select: { username: true } } },
    }),
    prisma.guildMember.findMany({
      where: { userId: { in: friendIds } },
      select: { userId: true },
    }),
    prisma.guildInvitation.findMany({
      where: { guildId, inviteeId: { in: friendIds } },
      select: { inviteeId: true },
    }),
  ]);
  const invitedFriends = new Set(pendingInvites.map((invite) => invite.inviteeId));
  const friendsInGuild = new Set(guildFriends.map((membership) => membership.userId));
  const eligibleCopies = await copiesToGive(
    copies.map(({ tradeCards, ...copy }) => ({
      ...copy,
      taken: tradeCards.length > 0 || (owner?.showcaseCards ?? []).includes(copy.id),
    })),
    (id) => hasBattleLockedCopy(prisma, [id]),
  );
  return {
    invitations,
    board,
    home: {
      lifetimeInfluence: lifetime._sum.points ?? 0,
      chest,
      mine: weekly.filter((w) => w.userId === userId),
      donors: weekly
        .filter((w) => w.kind === 'GIFT')
        .sort((a, b) => (b._sum.points ?? 0) - (a._sum.points ?? 0))
        .slice(0, 5)
        .map((w) => ({
          username: members.find((m) => m.userId === w.userId)?.user.username ?? 'Former member',
          points: w._sum.points ?? 0,
        })),
      friends: withRelated(friends, 'requester', 'addressee').map((f) => {
        const friend = f.requesterId === userId ? f.addressee : f.requester;
        return {
          ...friend,
          inGuild: friendsInGuild.has(friend.id),
          invited: invitedFriends.has(friend.id),
        };
      }),
      activity,
      wishlist: withRelated(wishes, 'user').map((w) => {
        const receiver = members.find((m) => m.userId === w.userId);
        const receivedToday =
          receipts.some((r) => r.userId === w.userId) ||
          (receiver?.lastGiftDay === giftDayKey() && receiver.cardsReceivedToday >= 1);
        const copyId = eligibleCopies.get(w.cardId) ?? null;
        return {
          id: w.id,
          userId: w.userId,
          username: w.user.username,
          cardId: w.cardId,
          title: w.card.displayTitle,
          rarity: w.card.rarity,
          picture: {
            cardId: w.cardId,
            displayTitle: w.card.displayTitle,
            imageUrl: resolveCardImage(w.card).url,
            isSensitive: w.card.isSensitive,
            snippet: w.card.snippet,
            categories: w.card.categories,
            focalX: 50,
            focalY: 30,
          },
          receivedToday: Boolean(receivedToday),
          copyId: !receivedToday && w.userId !== userId ? copyId : null,
        };
      }),
    },
  };
}

export async function manageGuild(userId: string, body: Record<string, unknown>) {
  return retryOnConflict(() =>
    prisma.$transaction(
      async (tx) => {
        const action = body.action;
        const targetId = typeof body.userId === 'string' ? body.userId : '';
        if (action === 'decline') {
          await tx.guildInvitation.deleteMany({
            where: { inviteeId: userId, guildId: String(body.guildId ?? '') },
          });
          return { ok: true };
        }
        const member = await tx.guildMember.findUnique({ where: { userId } });
        if (!member) throw new GuildActionError('Join a guild to use this feature.', 403);
        const guildId = member.guildId;
        if (action === 'clear-wishlist') {
          await tx.guildWishlist.deleteMany({ where: { guildId, userId } });
        } else if (action === 'invite') {
          const friend = await tx.friendship.findFirst({
            where: {
              status: 'ACCEPTED',
              OR: [
                { requesterId: userId, addresseeId: targetId },
                { requesterId: targetId, addresseeId: userId },
              ],
            },
          });
          if (!friend || targetId === userId)
            throw new GuildActionError('Choose a friend to invite.');
          const invitee = await tx.user.findUnique({
            where: { id: targetId },
            select: { isBot: true },
          });
          if (invitee?.isBot)
            throw new GuildActionError('This player does not take guild invitations.');
          if (await tx.guildMember.findUnique({ where: { userId: targetId } }))
            throw new GuildActionError('That friend is already in a guild.');
          await tx.guildInvitation.upsert({
            where: { guildId_inviteeId: { guildId, inviteeId: targetId } },
            create: { guildId, inviteeId: targetId, inviterId: userId },
            update: { inviterId: userId },
          });
        } else {
          if (member.role !== 'LEADER')
            throw new GuildActionError('Only the guild leader can do that.', 403);
          if (action === 'edit') {
            const name =
              typeof body.name === 'string' ? visibleText(body.name).replace(/\s+/g, ' ') : '';
            const description =
              typeof body.description === 'string' ? visibleText(body.description) : '';
            if (
              name.length < 3 ||
              name.length > 30 ||
              description.length > GUILD_DESCRIPTION_MAX_LENGTH
            )
              throw new GuildActionError(
                'Use a 3–30 character name and a description of at most 200 characters.',
              );
            if (guildNameReserved(name)) throw new GuildActionError(GUILD_NAME_RESERVED_MESSAGE);
            if (hasOffensiveWord(name) || hasOffensiveWord(description))
              throw new GuildActionError(GUILD_OFFENSIVE_MESSAGE);
            // Two older guilds may share a name in different cases: each can still
            // edit its description, and only a new name is checked.
            const current = await tx.guild.findUnique({
              where: { id: guildId },
              select: { name: true },
            });
            const taken =
              name !== current?.name &&
              (await tx.guild.findFirst({
                where: { id: { not: guildId }, name: sameUsername(name) },
                select: { id: true },
              }));
            if (taken) throw new GuildActionError('That guild name is taken.', 409);
            await tx.guild.update({
              where: { id: guildId },
              data: { name, description: description || null },
            });
          } else if (action === 'kick' || action === 'transfer') {
            const target = await tx.guildMember.findUnique({
              where: { userId: targetId },
              include: { user: { select: { isBot: true } } },
            });
            if (!target || target.guildId !== guildId)
              throw new GuildActionError('This player is no longer in your guild.', 404);
            if (targetId === userId)
              throw new GuildActionError('Choose another member of your guild.');
            // Players run by the game can't lead a guild.
            if (action === 'transfer' && target.user?.isBot === true)
              throw new GuildActionError('Choose a player to lead the guild.');
            if (action === 'kick') {
              // The chests already won stay won without this member's share.
              await keepReachedChests(tx, guildId);
              await tx.guildWishlist.deleteMany({ where: { guildId, userId: targetId } });
              await tx.guildMember.delete({ where: { userId: targetId } });
            } else {
              await tx.guildMember.update({ where: { userId }, data: { role: 'MEMBER' } });
              await tx.guildMember.update({
                where: { userId: targetId },
                data: { role: 'LEADER' },
              });
              await tx.guild.update({ where: { id: guildId }, data: { leaderId: targetId } });
            }
          } else throw new GuildActionError('That action isn’t available.');
        }
        return { ok: true };
      },
      { isolationLevel: 'Serializable' },
    ),
  );
}
