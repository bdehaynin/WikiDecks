/**
 * app/api/account/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for account deletion: auth, the confirm-username guard, and
 * the financial-obligation guards (active PRO subscription, a bid-upon
 * auction the caller is selling, an auction the caller is the standing
 * highest bidder on). Those last two exist because the cascade delete has
 * no way to make the counterparty whole afterwards - see the route's own
 * doc comment.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { DELETE, GET } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
const retrieve = vi.hoisted(() => vi.fn());
const sessions = vi.hoisted(() => ({
  list: vi.fn(async () => ({ data: [{ id: 'cs_open' }] })),
  expire: vi.fn(),
}));
vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({ subscriptions: { retrieve }, checkout: { sessions } }),
}));
const battles = vi.hoisted(() => ({
  forfeitLiveBattles: vi.fn(async () => ['rival']),
  handOverParties: vi.fn(),
}));
vi.mock('@/lib/server/wiki-battles', () => battles);
const keepReachedChests = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server/guild-chest', () => ({ keepReachedChests }));
const settleDueAuctions = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server/auctions', () => ({ settleDueAuctions }));
const push = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server/web-push', () => ({ sendWebPush: push }));
vi.mock('@/lib/prisma', () => {
  const tx = {
    user: { findUnique: vi.fn(), delete: vi.fn() },
    auction: { findFirst: vi.fn(), findMany: vi.fn(async () => [] as { id: string }[]) },
    card: { updateMany: vi.fn() },
    guild: { findMany: vi.fn(async () => []), update: vi.fn() },
    guildMember: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  const $transaction = vi.fn(async (run: (client: typeof tx) => unknown) => run(tx));
  return { prisma: { ...tx, $transaction } };
});

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedUser = vi.mocked(prisma.user.findUnique);
const mockedAuction = vi.mocked(prisma.auction.findFirst);
const mockedDelete = vi.mocked(prisma.user.delete);

function req(body: unknown): Request {
  return new Request('http://localhost/api/account', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue('u-1');
  mockedUser.mockResolvedValue({
    username: 'tester',
    subscriptionTier: 'FREE',
    subscriptionExpiresAt: null,
  } as never);
  mockedAuction.mockResolvedValue(null);
});

describe('GET /api/account', () => {
  const ends = new Date(Date.now() + 86_400_000);
  const pro = {
    username: 'tester',
    createdAt: new Date(),
    subscriptionTier: 'PRO',
    subscriptionExpiresAt: ends,
    _count: { coinPurchases: 0 },
  };

  it('says when a gifted PRO ends, so nobody is told they pay for it', async () => {
    mockedUser.mockResolvedValue({ ...pro, stripeSubscriptionId: null } as never);
    expect((await (await GET()).json()).giftedProUntil).toBe(ends.toISOString());
  });

  it('gives a paying member no gift date', async () => {
    mockedUser.mockResolvedValue({ ...pro, stripeSubscriptionId: 'sub_1' } as never);
    expect((await (await GET()).json()).giftedProUntil).toBeNull();
  });

  it.each([
    [0, true],
    [1, false],
  ])('after %i coin purchases, says the first one is still ahead: %s', async (bought, first) => {
    mockedUser.mockResolvedValue({ ...pro, _count: { coinPurchases: bought } } as never);
    expect((await (await GET()).json()).firstPurchase).toBe(first);
  });
});

describe('DELETE /api/account', () => {
  it('checks and deletes in one serializable transaction, so no bid slips in between', async () => {
    mockedDelete.mockResolvedValue({} as never);
    await DELETE(req({ confirm: 'tester' }));
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(prisma.$transaction).mock.calls[0]?.[1]).toMatchObject({
      isolationLevel: 'Serializable',
    });
  });

  it('leaves the nickname on the cards the player pulled first', async () => {
    await DELETE(req({ confirm: 'tester' }));
    const keep = vi.mocked(prisma.card.updateMany);
    expect(keep).toHaveBeenCalledWith({
      where: { firstPulledByUserId: 'u-1' },
      data: { firstPulledByUserId: null, firstPulledByDeletedName: 'tester' },
    });
    expect(keep.mock.invocationCallOrder[0]).toBeLessThan(
      mockedDelete.mock.invocationCallOrder[0]!,
    );
  });

  it('writes down the chests the guild won before the member goes', async () => {
    vi.mocked(prisma.guildMember.findUnique).mockResolvedValueOnce({ guildId: 'g' } as never);
    await DELETE(req({ confirm: 'tester' }));
    expect(keepReachedChests).toHaveBeenCalledWith(expect.anything(), 'g');
    expect(keepReachedChests.mock.invocationCallOrder[0]).toBeLessThan(
      mockedDelete.mock.invocationCallOrder[0]!,
    );
  });

  it('forfeits running battles and hands over group battles, but only when it goes through', async () => {
    await DELETE(req({ confirm: 'tester' }));
    expect(battles.forfeitLiveBattles).toHaveBeenCalledWith('u-1');
    expect(battles.handOverParties).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledWith('rival', expect.objectContaining({ url: '/battle' }));
    battles.forfeitLiveBattles.mockClear();
    mockedAuction.mockResolvedValue({ id: 'a-1' } as never);
    expect((await DELETE(req({ confirm: 'tester' }))).status).toBe(409);
    expect(battles.forfeitLiveBattles).not.toHaveBeenCalled();
  });

  it('requires sign-in', async () => {
    mockedUserId.mockResolvedValue(null);
    expect((await DELETE(req({ confirm: 'tester' }))).status).toBe(401);
  });

  it('requires the exact username', async () => {
    const res = await DELETE(req({ confirm: 'not-tester' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'CONFIRM_MISMATCH' });
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('blocks deletion while a PRO subscription is active', async () => {
    mockedUser.mockResolvedValue({
      username: 'tester',
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: new Date(Date.now() + 86_400_000),
      stripeSubscriptionId: 'sub_1',
    } as never);
    retrieve.mockResolvedValueOnce({ status: 'active', cancel_at_period_end: false });
    const res = await DELETE(req({ confirm: 'tester' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'ACTIVE_SUBSCRIPTION' });
    // Without an answer from Stripe the account stays, with the real reason.
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    retrieve.mockRejectedValueOnce(new Error('down'));
    expect((await DELETE(req({ confirm: 'tester' }))).status).toBe(503);
    expect(mockedDelete).not.toHaveBeenCalled();
    // A subscription Stripe never had cannot charge anyone.
    retrieve.mockRejectedValueOnce({ code: 'resource_missing' });
    expect((await DELETE(req({ confirm: 'tester' }))).status).toBe(200);
  });

  it('blocks deletion while Stripe retries a refused card, though the player is FREE', async () => {
    mockedUser.mockResolvedValue({ username: 'tester', stripeSubscriptionId: 'sub_1' } as never);
    retrieve.mockResolvedValueOnce({ status: 'past_due', cancel_at_period_end: false });
    expect((await DELETE(req({ confirm: 'tester' }))).status).toBe(409);
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('closes payment pages left open', async () => {
    mockedUser.mockResolvedValue({ username: 'tester', stripeCustomerId: 'cus_1' } as never);
    expect((await DELETE(req({ confirm: 'tester' }))).status).toBe(200);
    expect(sessions.expire).toHaveBeenCalledWith('cs_open');
  });

  it.each([
    ['a gift', null, null],
    ['already cancelled', 'sub_1', { status: 'active', cancel_at_period_end: true }],
    ['over at Stripe', 'sub_1', { status: 'canceled', cancel_at_period_end: false }],
  ])('allows deletion when PRO is %s', async (_label, stripeSubscriptionId, subscription) => {
    mockedUser.mockResolvedValue({
      username: 'tester',
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: new Date(Date.now() + 86_400_000),
      stripeSubscriptionId,
    } as never);
    mockedDelete.mockResolvedValue({} as never);
    if (subscription) retrieve.mockResolvedValueOnce(subscription);
    expect((await DELETE(req({ confirm: 'tester' }))).status).toBe(200);
  });

  // Regression test: deletion used to cascade-delete a seller's bid-upon
  // auction (and every Bid row on it) with no refund to the bidders whose
  // coins were escrowed - a side door around the rule that an auction with
  // bids can't even be cancelled normally.
  it('blocks deletion while selling an auction that has bids', async () => {
    mockedAuction.mockResolvedValue({ id: 'a-1' } as never);
    const res = await DELETE(req({ confirm: 'tester' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'ACTIVE_AUCTION_WITH_BIDS' });
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(mockedAuction).toHaveBeenNthCalledWith(1, {
      where: { sellerId: 'u-1', status: 'ACTIVE', currentBid: { gt: 0 } },
      select: { id: true },
    });
  });

  // Regression test: deletion used to cascade-delete the caller's own Bid
  // row on someone else's auction with no refund, leaving the auction's
  // cached currentBid pointing at coins nobody can be charged any more.
  it('blocks deletion while the standing highest bidder on an active auction', async () => {
    mockedAuction.mockImplementation((async ({ where }: { where: { sellerId?: string } }) =>
      where.sellerId ? null : { id: 'a-2' }) as never);
    const res = await DELETE(req({ confirm: 'tester' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'ACTIVE_BID' });
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(mockedAuction).toHaveBeenNthCalledWith(2, {
      where: { highestBidderId: 'u-1', status: 'ACTIVE' },
      select: { id: true },
    });
  });

  it('closes the lots and bids whose time is up before it checks them', async () => {
    vi.mocked(prisma.auction.findMany).mockResolvedValueOnce([{ id: 'over' }] as never);
    expect((await DELETE(req({ confirm: 'tester' }))).status).toBe(200);
    expect(settleDueAuctions).toHaveBeenCalledWith(expect.any(Date), 'over');
    expect(settleDueAuctions.mock.invocationCallOrder[0]).toBeLessThan(
      mockedAuction.mock.invocationCallOrder[0]!,
    );
  });

  it('answers deleted when another tab got there first', async () => {
    mockedDelete.mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'P2025' }));
    const res = await DELETE(req({ confirm: 'tester' }));
    expect(await res.json()).toEqual({ deleted: true });
  });

  it('deletes cleanly once every guard clears', async () => {
    mockedDelete.mockResolvedValue({} as never);
    const res = await DELETE(req({ confirm: 'tester' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(mockedDelete).toHaveBeenCalledWith({ where: { id: 'u-1' } });
  });

  it('hands a led guild to its longest-standing player before deleting', async () => {
    mockedDelete.mockResolvedValue({} as never);
    vi.mocked(prisma.guild.findMany).mockResolvedValueOnce([{ id: 'g-1' }] as never);
    vi.mocked(prisma.guildMember.findFirst).mockResolvedValueOnce({ userId: 'heir' } as never);
    const res = await DELETE(req({ confirm: 'tester' }));
    expect(res.status).toBe(200);
    expect(prisma.guildMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          guildId: 'g-1',
          userId: { not: 'u-1' },
          user: { isBot: false, NOT: expect.anything() },
        },
      }),
    );
    expect(prisma.guild.update).toHaveBeenCalledWith({
      where: { id: 'g-1' },
      data: { leaderId: 'heir' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mockedDelete).toHaveBeenCalledWith({ where: { id: 'u-1' } });
  });
});
