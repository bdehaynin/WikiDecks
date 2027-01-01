import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ user: vi.fn(), trade: vi.fn(), push: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: mocks.user }, trade: { findUnique: mocks.trade } },
}));
vi.mock('./web-push', () => ({ sendWebPush: mocks.push }));

import {
  pushChallenge,
  pushFriendAccepted,
  pushFriendRequest,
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
    await pushFriendAccepted('anna', 'ben');
    await pushChallenge('anna', 'ben', 'battle-1');
    expect(mocks.push.mock.calls.map(([to, message]) => [to, message.title, message.url])).toEqual([
      ['ben', 'Friend request from Anna', '/friends'],
      ['ben', 'Anna accepted your friend request', '/friends'],
      ['ben', 'Anna challenged you to a battle', '/battle/battle-1'],
    ]);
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
});
