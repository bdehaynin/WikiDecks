/**
 * lib/server/friend-push.ts
 * ---------------------------------------------------------------------------
 * What a friend does, told on the player's own devices: a friend request and its yes,
 * a trade offer and its answer, a battle challenge, a message, and what a guild does for one of
 * its players. The bell shows the same news, but only
 * to somebody who has the site open.
 *
 * Each one goes out after the response, so nobody waits for a push service,
 * and only to real players: bots answer on the spot and have no device.
 */

import 'server-only';

import { prisma } from '@/lib/prisma';
import { friendAcceptedTitle } from '@/lib/social';
import { offerContents, TRADE_ACCEPTED, TRADE_PENDING, TRADE_REJECTED } from '@/lib/trades';

import { afterResponse } from './after-response';
import { challengeAlertLimiter } from './shared-rate-limit';
import { areFriends } from './social';
import { sendWebPush } from './web-push';

async function usernameOf(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
  return user?.username ?? null;
}

export async function pushChallenge(fromId: string, toId: string, battleId: string): Promise<void> {
  await afterResponse('friend-push/challenge', async () => {
    const name = (await usernameOf(fromId)) ?? 'A player';
    await sendWebPush(toId, {
      title: `${name} challenged you to a battle`,
      body: 'Accept it, then choose your deck.',
      url: `/battle/${battleId}`,
      tag: `battle-invite:${battleId}`,
    });
  });
}

export async function pushFriendRequest(fromId: string, toId: string): Promise<void> {
  await afterResponse('friend-push/request', async () => {
    const name = await usernameOf(fromId);
    if (!name) return;
    await sendWebPush(toId, {
      title: `Friend request from ${name}`,
      body: 'Accept it to trade, chat and battle together.',
      url: '/friends',
      tag: `friend-request:${fromId}`,
    });
  });
}

/** `accepterId` said yes to a request or an invite link `requesterId` had sent. */
export async function pushFriendAccepted(accepterId: string, requesterId: string): Promise<void> {
  await afterResponse('friend-push/accepted', async () => {
    const friendship = await prisma.friendship.findFirst({
      where: { requesterId, addresseeId: accepterId, status: 'ACCEPTED' },
      select: {
        createdAt: true,
        updatedAt: true,
        addressee: { select: { username: true, createdAt: true } },
      },
    });
    if (!friendship?.addressee) return;
    await sendWebPush(requesterId, {
      title: friendAcceptedTitle(friendship.addressee, friendship),
      body: 'You can now trade, chat and battle together.',
      url: '/friends',
      tag: `friend-accepted:${accepterId}`,
    });
  });
}

async function guildNameOf(memberId: string): Promise<string | null> {
  const member = await prisma.guildMember.findUnique({
    where: { userId: memberId },
    select: { guild: { select: { name: true } } },
  });
  return member?.guild.name ?? null;
}

export async function pushGuildInvite(fromId: string, toId: string): Promise<void> {
  await afterResponse('friend-push/guild-invite', async () => {
    const [name, guild] = await Promise.all([usernameOf(fromId), guildNameOf(fromId)]);
    if (!name || !guild) return;
    await sendWebPush(toId, {
      title: `${name} invited you to a guild`,
      body: `Join ${guild} to fill the weekly chests and gift cards together.`,
      url: '/guilds',
      tag: `guild-invite:${fromId}`,
    });
  });
}

/** The leader handed the guild over. */
export async function pushGuildLead(fromId: string, toId: string): Promise<void> {
  await afterResponse('friend-push/guild-lead', async () => {
    const [name, guild] = await Promise.all([usernameOf(fromId), guildNameOf(toId)]);
    if (!name || !guild) return;
    await sendWebPush(toId, {
      title: `You now lead ${guild}`,
      body: `${name} handed the guild over to you.`,
      url: '/guilds',
      tag: 'guild-lead',
    });
  });
}

/** A card from the guild wishlist reached the player who wanted it. */
export async function pushGuildGift(
  giverId: string,
  receiverId: string,
  displayTitle: string,
): Promise<void> {
  await afterResponse('friend-push/guild-gift', async () => {
    const name = await usernameOf(giverId);
    if (!name) return;
    await sendWebPush(receiverId, {
      title: `${name} gave you ${displayTitle}`,
      body: 'It was on your guild wishlist, and it is now in your collection.',
      url: '/collection',
      tag: `guild-gift:${giverId}`,
    });
  });
}

/** A new offer or a counter-offer, to the player who has to answer it. */
export async function pushTradeOffer(tradeId: string): Promise<void> {
  await afterResponse('friend-push/trade-offer', async () => {
    const trade = await prisma.trade.findUnique({
      where: { id: tradeId },
      select: {
        status: true,
        receiverId: true,
        senderCoins: true,
        receiverCoins: true,
        sender: { select: { username: true } },
        receiver: { select: { isBot: true } },
        offeredCards: { select: { side: true } },
      },
    });
    if (!trade || trade.status !== TRADE_PENDING || trade.receiver.isBot) return;
    const theirs = trade.offeredCards.filter((card) => card.side === 'SENDER').length;
    const give = offerContents(theirs, trade.senderCoins);
    const ask = offerContents(trade.offeredCards.length - theirs, trade.receiverCoins);
    await sendWebPush(trade.receiverId, {
      title: `Trade offer from ${trade.sender.username}`,
      body:
        ask === 'nothing' ? `A gift for you: ${give}.` : `They give ${give} for ${ask} of yours.`,
      url: '/trades',
      tag: `trade-offer:${tradeId}`,
    });
  });
}

/** The answer to an offer, to the player who made it. */
export async function pushTradeAnswer(tradeId: string): Promise<void> {
  await afterResponse('friend-push/trade-answer', async () => {
    const trade = await prisma.trade.findUnique({
      where: { id: tradeId },
      select: {
        status: true,
        senderId: true,
        receiver: { select: { username: true } },
        sender: { select: { isBot: true } },
      },
    });
    if (!trade || trade.sender.isBot) return;
    const accepted = trade.status === TRADE_ACCEPTED;
    if (!accepted && trade.status !== TRADE_REJECTED) return;
    await sendWebPush(trade.senderId, {
      title: `${trade.receiver.username} ${accepted ? 'accepted' : 'declined'} your trade`,
      body: accepted ? 'The swap is done.' : 'You can always send another offer.',
      url: '/trades?tab=history',
      tag: `trade-answer:${tradeId}`,
    });
  });
}

/** A friend waits in a group battle: told even while older messages are unread. */
async function rangForParty(fromId: string, toId: string, code: string): Promise<boolean> {
  if (!(await areFriends(fromId, toId))) return false;
  if (!(await challengeAlertLimiter.attempt(`party:${fromId}:${toId}`)).allowed) return false;
  const name = await usernameOf(fromId);
  if (!name) return false;
  await sendWebPush(toId, {
    title: `${name} invites you to a group battle`,
    body: 'Join before the game starts.',
    url: `/battle/group/${code}`,
    tag: `party-invite:${fromId}`,
  });
  return true;
}

/** Somebody who read or wrote here this lately is still in the conversation. */
const CHATTING_MS = 5 * 60_000;

/**
 * The first message of a conversation, to a player who is not in it: one ring for ten messages in a
 * row, and none while both are talking. Their words stay out: a stranger may write too, and the
 * phone may be locked.
 */
export async function pushMessage(message: {
  id: string;
  senderId: string;
  receiverId: string;
  /** The group battle it invites to. */
  partyCode?: string;
}): Promise<void> {
  await afterResponse('friend-push/message', async () => {
    const { id, senderId, receiverId, partyCode } = message;
    if (partyCode && (await rangForParty(senderId, receiverId, partyCode))) return;
    const latest = {
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, readAt: true },
    } as const;
    const [before, answer, name] = await Promise.all([
      prisma.directMessage.findFirst({
        where: { senderId, receiverId, id: { not: id } },
        ...latest,
      }),
      prisma.directMessage.findFirst({
        where: { senderId: receiverId, receiverId: senderId },
        ...latest,
      }),
      usernameOf(senderId),
    ]);
    const since = Date.now() - CHATTING_MS;
    if (!name || (before && (!before.readAt || before.readAt.getTime() > since))) return;
    if (answer && answer.createdAt.getTime() > since) return;
    await sendWebPush(receiverId, {
      title: `New message from ${name}`,
      body: 'Open it to read and reply.',
      url: `/messages?with=${senderId}`,
      tag: `message:${senderId}`,
    });
  });
}
