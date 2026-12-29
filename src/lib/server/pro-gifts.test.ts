import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  areFriends: vi.fn(),
  giftFind: vi.fn(),
  giftCreate: vi.fn(),
  giftClaim: vi.fn(),
  userUpdate: vi.fn(),
  queryRaw: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('./social', () => ({ areFriends: mocks.areFriends }));
vi.mock('@/lib/prisma', () => {
  const tx = {
    proGift: {
      findUnique: mocks.giftFind,
      create: mocks.giftCreate,
      updateMany: mocks.giftClaim,
    },
    user: { findUnique: mocks.findUser, update: mocks.userUpdate },
    $queryRaw: mocks.queryRaw,
  };
  return {
    prisma: {
      user: { findUnique: mocks.findUser },
      $transaction: (run: (client: typeof tx) => unknown) => run(tx),
    },
  };
});

import { checkGiftRecipient, grantProGift, reverseProGift } from './pro-gifts';

const NOW = new Date('2026-12-20T12:00:00Z');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.areFriends.mockResolvedValue(true);
  mocks.giftFind.mockResolvedValue(null);
  mocks.queryRaw.mockResolvedValue([]);
  mocks.findUser.mockResolvedValue({
    id: 'u-friend',
    username: 'Friend',
    isBot: false,
    isHouse: false,
    subscriptionTier: 'FREE',
    subscriptionExpiresAt: null,
    giftedProUntil: null,
  });
});

describe('checkGiftRecipient', () => {
  it('accepts a friend without PRO', async () => {
    expect(await checkGiftRecipient('u-me', 'u-friend')).toEqual({
      ok: true,
      recipient: { id: 'u-friend', username: 'Friend' },
    });
  });

  it('refuses yourself, strangers and paying subscribers', async () => {
    expect(await checkGiftRecipient('u-me', 'u-me')).toMatchObject({ ok: false, status: 400 });
    mocks.areFriends.mockResolvedValueOnce(false);
    expect(await checkGiftRecipient('u-me', 'u-friend')).toMatchObject({ ok: false, status: 403 });
    mocks.findUser.mockResolvedValueOnce({
      id: 'u-friend',
      username: 'Friend',
      isBot: false,
      isHouse: false,
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: new Date(Date.now() + 86_400_000),
      giftedProUntil: null,
    });
    expect(await checkGiftRecipient('u-me', 'u-friend')).toMatchObject({
      ok: false,
      status: 409,
      message: 'Friend already has a PRO subscription.',
    });
  });

  it('refuses a suspended friend, before any payment', async () => {
    mocks.findUser.mockResolvedValue({
      id: 'u-friend',
      username: 'Friend',
      isBot: false,
      isHouse: false,
      suspendedAt: new Date(),
      suspendedUntil: null,
    });
    expect(await checkGiftRecipient('u-me', 'u-friend')).toMatchObject({ ok: false, status: 409 });
  });

  it('refuses bots', async () => {
    mocks.findUser.mockResolvedValueOnce({ id: 'u-bot', isBot: true, isHouse: false });
    expect(await checkGiftRecipient('u-me', 'u-bot')).toMatchObject({ ok: false, status: 404 });
  });
});

describe('grantProGift', () => {
  const session = {
    id: 'cs_gift',
    amount_total: 2199,
    currency: 'usd',
    metadata: {
      userId: 'u-me',
      kind: 'pro_gift',
      recipientId: 'u-friend',
      months: '3',
      note: 'Enjoy!',
    },
  };

  it('records the gift and makes the friend PRO for the months bought', async () => {
    expect(await grantProGift(session, NOW)).toBe('granted');
    const end = new Date('2027-03-20T12:00:00Z');
    expect(mocks.giftCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        stripeSessionId: 'cs_gift',
        senderId: 'u-me',
        recipientId: 'u-friend',
        months: 3,
        startsAt: NOW,
        endsAt: end,
        note: 'Enjoy!',
      }),
    });
    expect(mocks.userUpdate).toHaveBeenCalledWith({
      where: { id: 'u-friend' },
      data: { giftedProUntil: end, subscriptionTier: 'PRO', subscriptionExpiresAt: end },
    });
  });

  it('does nothing on a redelivery', async () => {
    mocks.giftFind.mockResolvedValue({ id: 'g1' });
    expect(await grantProGift(session, NOW)).toBe('duplicate');
    expect(mocks.userUpdate).not.toHaveBeenCalled();
  });

  it('ignores a length that is not on sale', async () => {
    expect(
      await grantProGift({ ...session, metadata: { ...session.metadata, months: '24' } }, NOW),
    ).toBe('invalid');
    expect(mocks.giftCreate).not.toHaveBeenCalled();
  });
});

describe('reverseProGift', () => {
  it('takes the time off once when Stripe announces a dispute twice at once', async () => {
    mocks.giftFind.mockResolvedValue({
      id: 'g1',
      recipientId: 'u-friend',
      startsAt: NOW,
      endsAt: new Date('2027-01-20T12:00:00Z'),
    });
    mocks.giftClaim.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await reverseProGift('cs')).toBe('u-friend');
    expect(await reverseProGift('cs')).toBeNull();
    expect(mocks.userUpdate).toHaveBeenCalledTimes(1);
  });
});
