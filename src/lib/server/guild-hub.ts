import 'server-only';
import { prisma } from '@/lib/prisma';
import { giftDayKey, GUILD_DESCRIPTION_MAX_LENGTH } from '@/lib/guilds';
import { weeklyGuildBoard, weeklyGuildContributions } from './guild-weekly';
import { hasBattleLockedCopy } from './battle-copy-lock';
import { isTransactionConflict } from './transaction-errors';
import { CARD_FACE_SELECT } from './card-face-select';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { cardSummary } from '@/lib/card-summary';

export class GuildActionError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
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
      card: { select: { ...CARD_FACE_SELECT, customImageUrl: true } },
      user: { select: { username: true } },
    },
  });
  const [copies, activity, lifetime, weekly, friends, receipts] = await Promise.all([
    prisma.userCard.findMany({
      where: { userId, cardId: { in: wishes.map((w) => w.cardId) } },
      select: {
        id: true,
        cardId: true,
        inAuction: true,
        isFavorite: true,
        tradeCards: { where: { trade: { status: 'PENDING' } }, select: { id: true } },
      },
    }),
    prisma.guildMessage.findMany({
      where: { guildId },
      take: 20,
      orderBy: { createdAt: 'desc' },
      include: { author: { select: { username: true } } },
    }),
    prisma.guildActivity.aggregate({ where: { guildId, kind: 'GIFT' }, _sum: { points: true } }),
    weeklyGuildContributions(guildId),
    prisma.friendship.findMany({
      where: { status: 'ACCEPTED', OR: [{ requesterId: userId }, { addresseeId: userId }] },
      include: {
        requester: { select: { id: true, username: true } },
        addressee: { select: { id: true, username: true } },
      },
    }),
    prisma.guildGiftReceipt.findMany({
      where: { day: giftDayKey(), userId: { in: wishes.map((w) => w.userId) } },
      select: { userId: true },
    }),
  ]);
  const members = await prisma.guildMember.findMany({
    where: { guildId },
    include: { user: { select: { username: true } } },
  });
  const eligibleCopies: typeof copies = [];
  const copyCounts = new Map<string, number>();
  for (const copy of copies) copyCounts.set(copy.cardId, (copyCounts.get(copy.cardId) ?? 0) + 1);
  const requested = new Set(wishes.map((w) => w.cardId));
  for (const copy of copies) {
    if (eligibleCopies.some((c) => c.cardId === copy.cardId)) continue;
    if (
      !requested.has(copy.cardId) ||
      copy.inAuction ||
      copy.isFavorite ||
      copy.tradeCards.length ||
      (copyCounts.get(copy.cardId) ?? 0) < 2
    )
      continue;
    if (!(await hasBattleLockedCopy(prisma, [copy.id]))) eligibleCopies.push(copy);
  }
  return {
    invitations,
    board,
    home: {
      lifetimeInfluence: lifetime._sum.points ?? 0,
      mine: weekly.filter((w) => w.userId === userId),
      donors: weekly
        .filter((w) => w.kind === 'GIFT')
        .sort((a, b) => (b._sum.points ?? 0) - (a._sum.points ?? 0))
        .slice(0, 5)
        .map((w) => ({
          username: members.find((m) => m.userId === w.userId)?.user.username ?? 'Former member',
          points: w._sum.points ?? 0,
        })),
      friends: friends.map((f) => (f.requesterId === userId ? f.addressee : f.requester)),
      activity,
      wishlist: wishes.map((w) => {
        const receiver = members.find((m) => m.userId === w.userId);
        const receivedToday =
          receipts.some((r) => r.userId === w.userId) ||
          (receiver?.lastGiftDay === giftDayKey() && receiver.cardsReceivedToday >= 1);
        const copy = eligibleCopies.find((c) => c.cardId === w.cardId);
        const artwork = resolveCardImage({
          wikiTitle: w.card.wikiTitle,
          customImageUrl: w.card.customImageUrl,
          imageUrl: w.card.imageUrl,
        });
        return {
          id: w.id,
          userId: w.userId,
          username: w.user.username,
          cardId: w.cardId,
          title: w.card.displayTitle,
          wikiTitle: w.card.wikiTitle,
          snippet: cardSummary(w.card.snippet),
          imageUrl: artwork.url,
          pageUrl:
            w.card.pageUrl ??
            `https://en.wikipedia.org/wiki/${encodeURIComponent(w.card.wikiTitle.replace(/ /g, '_'))}`,
          pageviews: w.card.pageviews,
          categories: w.card.categories,
          isSensitive: w.card.isSensitive,
          rarity: w.card.rarity,
          atk: w.card.atk,
          def: w.card.def,
          receivedToday: Boolean(receivedToday),
          copyId: !receivedToday && w.userId !== userId ? (copy?.id ?? null) : null,
        };
      }),
    },
  };
}

export async function manageGuild(userId: string, body: Record<string, unknown>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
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
          if (!member) throw new GuildActionError('Join a guild first.', 403);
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
              throw new GuildActionError('Choose one of your friends.');
            if (await tx.guildMember.findUnique({ where: { userId: targetId } }))
              throw new GuildActionError('That friend already belongs to a guild.');
            await tx.guildInvitation.upsert({
              where: { guildId_inviteeId: { guildId, inviteeId: targetId } },
              create: { guildId, inviteeId: targetId, inviterId: userId },
              update: { inviterId: userId },
            });
          } else {
            if (member.role !== 'LEADER')
              throw new GuildActionError('Only the leader can do that.', 403);
            if (action === 'edit') {
              const name = typeof body.name === 'string' ? body.name.trim() : '';
              const description =
                typeof body.description === 'string' ? body.description.trim() : '';
              if (
                name.length < 3 ||
                name.length > 30 ||
                description.length > GUILD_DESCRIPTION_MAX_LENGTH
              )
                throw new GuildActionError(
                  'Use a 3–30 character name and a description of at most 200 characters.',
                );
              await tx.guild.update({
                where: { id: guildId },
                data: { name, description: description || null },
              });
            } else if (action === 'kick' || action === 'transfer') {
              const target = await tx.guildMember.findUnique({ where: { userId: targetId } });
              if (!target || target.guildId !== guildId || targetId === userId)
                throw new GuildActionError('Choose another member of your guild.');
              if (action === 'kick') {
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
            } else throw new GuildActionError('Unknown guild action.');
          }
          return { ok: true };
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (attempt >= 2 || !isTransactionConflict(error)) throw error;
    }
  }
}
