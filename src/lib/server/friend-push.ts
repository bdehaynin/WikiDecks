/**
 * lib/server/friend-push.ts
 * ---------------------------------------------------------------------------
 * What a friend does, told on the player's own devices: a friend request and its yes,
 * a trade offer and its answer, a battle challenge. The bell shows the same news, but only to somebody who has the site open.
 *
 * Each one goes out after the response, so nobody waits for a push service,
 * and only to real players: bots answer on the spot and have no device.
 */

import 'server-only';

import { prisma } from '@/lib/prisma';
import { offerContents, TRADE_ACCEPTED, TRADE_PENDING, TRADE_REJECTED } from '@/lib/trades';

import { afterResponse } from './after-response';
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

/** `accepterId` said yes to a request `requesterId` had sent. */
export async function pushFriendAccepted(accepterId: string, requesterId: string): Promise<void> {
  await afterResponse('friend-push/accepted', async () => {
    const name = await usernameOf(accepterId);
    if (!name) return;
    await sendWebPush(requesterId, {
      title: `${name} accepted your friend request`,
      body: 'You can now trade, chat and battle together.',
      url: '/friends',
      tag: `friend-accepted:${accepterId}`,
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
