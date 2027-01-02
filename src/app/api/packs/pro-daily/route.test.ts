import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST, GET } from './route';
const mock = vi.hoisted(() => ({
  userId: vi.fn(),
  user: vi.fn(),
  draw: vi.fn(),
  guard: vi.fn(),
  claim: vi.fn(),
  grant: vi.fn(),
  record: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mock.userId }));
vi.mock('@/lib/server/pack-opener', () => ({ openPackFromDefinition: mock.draw }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: mock.guard }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: mock.user }, $transaction: mock.transaction },
}));
const card = { id: 'article', wikiTitle: 'Article', displayTitle: 'Article', rarity: 'COMMON' };
function request(body: unknown = {}) {
  return new Request('https://example.test/api/packs/pro-daily', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  mock.userId.mockResolvedValue('owner');
  mock.user.mockResolvedValue({
    subscriptionTier: 'PRO',
    subscriptionExpiresAt: new Date(Date.now() + 86400000),
    dailyProPackClaimedAt: null,
    proPackCredits: 0,
  });
  mock.guard.mockResolvedValue({ allowed: true });
  mock.draw.mockResolvedValue({
    source: 'database',
    seed: 'test',
    cards: Array(15).fill(card),
    variants: Array(15).fill({ isShiny: false, isFullArt: false }),
    deliveredRarities: Array(15).fill('COMMON'),
  });
  mock.claim.mockResolvedValue({ count: 1 });
  mock.grant.mockResolvedValue({ count: 15 });
  mock.transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn({
      user: { updateMany: mock.claim },
      card: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      userCard: { createMany: mock.grant },
      playerActivity: { create: mock.record },
    }),
  );
});
describe('daily PRO opening', () => {
  it('reads the persisted cooldown without drawing any cards', async () => {
    const claimedAt = new Date();
    mock.user.mockResolvedValue({
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: null,
      dailyProPackClaimedAt: claimedAt,
    });
    const result = await (await GET()).json();
    expect(result.nextClaimAt).toBe(new Date(claimedAt.getTime() + 86400000).toISOString());
    expect(mock.draw).not.toHaveBeenCalled();
    expect(mock.transaction).not.toHaveBeenCalled();
  });
  it('grants all 15 slots as distinct copies, including repeated articles', async () => {
    const response = await POST(request());
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result.opening.cards).toHaveLength(15);
    expect(
      new Set(result.opening.cards.map((c: { userCardId: string }) => c.userCardId)).size,
    ).toBe(15);
    expect(mock.draw).toHaveBeenCalledOnce();
    expect(mock.draw.mock.calls[0]![0]).toMatchObject({ id: 'pro-daily', cardCount: 15 });
    expect(mock.grant.mock.calls[0]![0].data).toHaveLength(15);
    expect(mock.record.mock.calls[0]![0].data).toMatchObject({
      userId: 'owner',
      kind: 'PACK',
      points: 0,
    });
  });
  it('does not consume the entitlement for a short draw', async () => {
    mock.draw.mockResolvedValue({ source: 'database', cards: [card] });
    expect((await POST(request())).status).toBe(503);
    expect(mock.transaction).not.toHaveBeenCalled();
  });
  it('does no draw when bot verification is required', async () => {
    mock.guard.mockResolvedValue({
      allowed: false,
      status: 428,
      code: 'TURNSTILE_REQUIRED',
      message: 'Verify',
    });
    expect((await POST(request())).status).toBe(428);
    expect(mock.draw).not.toHaveBeenCalled();
  });
  it('grants no copies if a concurrent claim wins', async () => {
    mock.claim.mockResolvedValue({ count: 0 });
    expect((await POST(request())).status).toBe(429);
    expect(mock.grant).not.toHaveBeenCalled();
  });
  describe('with a pack from a Booster Recharge', () => {
    const spends = {
      where: { id: 'owner', proPackCredits: { gt: 0 } },
      data: { proPackCredits: { decrement: 1 }, packsOpened: { increment: 1 } },
    };

    it('opens it without PRO', async () => {
      mock.user.mockResolvedValue({
        subscriptionTier: 'FREE',
        subscriptionExpiresAt: null,
        dailyProPackClaimedAt: null,
        proPackCredits: 1,
      });
      const response = await POST(request());
      expect(response.status).toBe(201);
      expect((await response.json()).nextClaimAt).toBeNull();
      expect(mock.claim).toHaveBeenCalledWith(spends);
      expect(mock.grant.mock.calls[0]![0].data).toHaveLength(15);
    });

    it('keeps it for later while the daily pack is due', async () => {
      mock.user.mockResolvedValue({
        subscriptionTier: 'PRO',
        subscriptionExpiresAt: null,
        dailyProPackClaimedAt: null,
        proPackCredits: 1,
      });
      expect((await POST(request())).status).toBe(201);
      expect(mock.claim.mock.calls[0]![0].data).toEqual({
        dailyProPackClaimedAt: expect.any(Date),
        packsOpened: { increment: 1 },
      });
    });

    it('opens it once the daily pack is claimed, and leaves the daily clock alone', async () => {
      const claimedAt = new Date(Date.now() - 3_600_000);
      mock.user.mockResolvedValue({
        subscriptionTier: 'PRO',
        subscriptionExpiresAt: null,
        dailyProPackClaimedAt: claimedAt,
        proPackCredits: 1,
      });
      const response = await POST(request());
      expect(response.status).toBe(201);
      expect((await response.json()).nextClaimAt).toBe(
        new Date(claimedAt.getTime() + 86_400_000).toISOString(),
      );
      expect(mock.claim).toHaveBeenCalledWith(spends);
    });

    it('grants nothing when another tab spent the last one first', async () => {
      mock.user.mockResolvedValue({
        subscriptionTier: 'FREE',
        subscriptionExpiresAt: null,
        dailyProPackClaimedAt: null,
        proPackCredits: 1,
      });
      mock.claim.mockResolvedValue({ count: 0 });
      expect((await POST(request())).status).toBe(429);
      expect(mock.grant).not.toHaveBeenCalled();
    });
  });
  it('rejects expired PRO before drawing or checking Turnstile', async () => {
    mock.user.mockResolvedValue({
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: new Date(0),
      proPackCredits: 0,
    });
    expect((await POST(request())).status).toBe(403);
    expect(mock.draw).not.toHaveBeenCalled();
    expect(mock.guard).not.toHaveBeenCalled();
  });
  it('rejects anonymous requests', async () => {
    mock.userId.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(401);
    expect(mock.user).not.toHaveBeenCalled();
  });
});
