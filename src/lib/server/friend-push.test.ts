import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  trade: vi.fn(),
  push: vi.fn(),
  message: vi.fn(),
  member: vi.fn(),
  friendship: vi.fn(),
  allowed: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: mocks.user },
    trade: { findUnique: mocks.trade },
    guildMember: { findUnique: mocks.member },
    directMessage: { findFirst: mocks.message },
    friendship: { findFirst: mocks.friendship },
  },
}));
vi.mock('./shared-rate-limit', () => ({ challengeAlertLimiter: { attempt: mocks.allowed } }));
vi.mock('./web-push', () => ({ sendWebPush: mocks.push }));

import {
  pushChallenge,
  pushFriendAccepted,
  pushFriendRequest,
  pushGuildGift,
  pushGuildInvite,
  pushGuildLead,
  pushMessage,
  pushTradeAnswer,
  pushTradeOffer,
} from './friend-push';

const offer = {
  status: 'PENDING',
  senderId: 'anna',
  receiverId: 'ben',
  senderCoins: 50,
  receiverCoins: 0,
  sender: { username: 'Anna', isBot: false },
  receiver: { username: 'Ben', isBot: false },
  offeredCards: [{ side: 'SENDER' }, { side: 'SENDER' }, { side: 'RECEIVER' }],
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ username: 'Anna' });
  mocks.trade.mockResolvedValue(offer);
});

describe('what a friend does reaches the other player', () => {
  it('names who sent a request, who accepted it and who challenges', async () => {
    await pushFriendRequest('anna', 'ben');
    mocks.friendship.mockResolvedValueOnce({
      createdAt: new Date('2027-01-01T10:00:00Z'),
      updatedAt: new Date('2027-01-01T12:00:00Z'),
      addressee: { username: 'Anna', createdAt: new Date('2026-12-01T10:00:00Z') },
    });
    await pushFriendAccepted('anna', 'ben');
    await pushChallenge('anna', 'ben', 'battle-1');
    expect(mocks.push.mock.calls.map(([to, message]) => [to, message.title, message.url])).toEqual([
      ['ben', 'Friend request from Anna', '/friends'],
      ['ben', 'Anna accepted your friend request', '/friends'],
      ['ben', 'Anna challenged you to a battle', '/battle/battle-1'],
    ]);
  });

  it('names the player and the guild behind an invitation, a new leader and a gift', async () => {
    mocks.member.mockResolvedValue({ guild: { name: 'Night Owls' } });
    await pushGuildInvite('anna', 'ben');
    await pushGuildLead('anna', 'ben');
    await pushGuildGift('anna', 'ben', 'Ada Lovelace');
    expect(mocks.push.mock.calls.map(([to, message]) => [to, message.title, message.url])).toEqual([
      ['ben', 'Anna invited you to a guild', '/guilds'],
      ['ben', 'You now lead Night Owls', '/guilds'],
      ['ben', 'Anna gave you Ada Lovelace', '/collection'],
    ]);
  });

  it('says nothing about a guild the player has left since', async () => {
    mocks.member.mockResolvedValue(null);
    await pushGuildInvite('anna', 'ben');
    await pushGuildLead('anna', 'ben');
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('tells the receiver what an offer holds, and calls a gift a gift', async () => {
    await pushTradeOffer('t-1');
    expect(mocks.push).toHaveBeenLastCalledWith(
      'ben',
      expect.objectContaining({
        title: 'Trade offer from Anna',
        body: 'They give 2 cards and 50 WikiCoins for 1 card of yours.',
      }),
    );
    mocks.trade.mockResolvedValue({
      ...offer,
      senderCoins: 0,
      offeredCards: [{ side: 'SENDER' }],
    });
    await pushTradeOffer('t-1');
    expect(mocks.push.mock.lastCall?.[1].body).toBe('A gift for you: 1 card.');
  });

  it('stays quiet about an offer already settled, or made to a bot', async () => {
    mocks.trade.mockResolvedValue({ ...offer, status: 'CANCELLED' });
    await pushTradeOffer('t-1');
    await pushTradeAnswer('t-1');
    mocks.trade.mockResolvedValue({ ...offer, receiver: { username: 'Bot', isBot: true } });
    await pushTradeOffer('t-1');
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('brings the answer back to the player who made the offer', async () => {
    mocks.trade.mockResolvedValue({ ...offer, status: 'ACCEPTED' });
    await pushTradeAnswer('t-1');
    mocks.trade.mockResolvedValue({ ...offer, status: 'REJECTED' });
    await pushTradeAnswer('t-1');
    expect(mocks.push.mock.calls.map(([to, message]) => [to, message.title])).toEqual([
      ['anna', 'Ben accepted your trade'],
      ['anna', 'Ben declined your trade'],
    ]);
  });

  it('never fails the action it follows', async () => {
    mocks.user.mockRejectedValue(new Error('database away'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(pushFriendRequest('anna', 'ben')).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  describe('a message', () => {
    const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
    /** The sender's message before this one, then the receiver's latest answer. */
    const ring = async (before: object | null, answer: object | null) => {
      mocks.message.mockImplementation(async ({ where }) =>
        where.senderId === 'anna' ? before : answer,
      );
      await pushMessage({ id: 'm-2', senderId: 'anna', receiverId: 'ben' });
      return mocks.push.mock.calls.length;
    };

    it('rings for the first one, without its words', async () => {
      expect(await ring(null, null)).toBe(1);
      expect(mocks.push).toHaveBeenCalledWith('ben', {
        title: 'New message from Anna',
        body: 'Open it to read and reply.',
        url: '/messages?with=anna',
        tag: 'message:anna',
      });
    });

    it('rings again once an old conversation starts anew', async () => {
      const old = { createdAt: minutesAgo(90), readAt: minutesAgo(80) };
      expect(await ring(old, old)).toBe(1);
    });

    it('stays quiet while earlier ones wait, and while both are talking', async () => {
      expect(await ring({ createdAt: minutesAgo(90), readAt: null }, null)).toBe(0);
      expect(await ring({ createdAt: minutesAgo(90), readAt: minutesAgo(1) }, null)).toBe(0);
      expect(await ring(null, { createdAt: minutesAgo(2), readAt: null })).toBe(0);
    });

    it('rings for a group battle a friend waits in, whatever is unread', async () => {
      mocks.message.mockResolvedValue({ createdAt: minutesAgo(90), readAt: null });
      const invite = async (friends: boolean, allowed: boolean) => {
        mocks.push.mockClear();
        mocks.friendship.mockResolvedValue(friends ? { id: 'f' } : null);
        mocks.allowed.mockResolvedValue({ allowed });
        await pushMessage({
          id: 'm-2',
          senderId: 'anna',
          receiverId: 'ben',
          partyCode: 'ABC234',
        });
        return mocks.push.mock.calls.map(([, push]) => [push.title, push.url]);
      };
      expect(await invite(true, true)).toEqual([
        ['Anna invites you to a group battle', '/battle/group/ABC234'],
      ]);
      // Sent over and over, or by somebody who is not a friend: an ordinary message.
      expect(await invite(true, false)).toEqual([]);
      expect(await invite(false, true)).toEqual([]);
    });
  });
});
