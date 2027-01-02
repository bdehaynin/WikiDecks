/**
 * app/api/packs/purchase/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for paid booster purchases: auth, validation, bot gating and
 * the transactional outcomes (grants, variants, duplicate instances).
 *
 * No database, no network: the session, Turnstile and Prisma are mocked.
 * The draw itself runs for real (seeded by the server at runtime), so the
 * assertions pin structural properties - slot count, ascending reveal,
 * per-slot variants - rather than exact cards. Atomicity and race safety
 * live in the `UPDATE ... WHERE coins >= cost` pattern, which the
 * insufficient-funds case exercises from the route's side.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { guardPackAction } from '@/lib/server/pack-action-guard';
import { getPackDrawPool } from '@/lib/server/cards';
import { prisma } from '@/lib/prisma';
import { POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { $transaction: vi.fn() },
}));
vi.mock('@/lib/server/cards', () => ({ getPackDrawPool: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedPackGuard = vi.mocked(guardPackAction);
const mockedPool = vi.mocked(getPackDrawPool);
const mockedTransaction = vi.mocked(prisma.$transaction);

function catalogueCard(id: string, rarity: string, title: string) {
  return {
    id,
    wikiTitle: title,
    displayTitle: title,
    snippet: `${title} snippet.`,
    extract: `${title} opening paragraph.`,
    imageUrl: null,
    customImageUrl: null,
    pageUrl: null,
    rarity,
    atk: 60,
    def: 55,
    pageviews: 1000,
    categories: ['Physics'],
  };
}

function catalogue() {
  return [
    catalogueCard('c-common', 'COMMON', 'Common Card'),
    catalogueCard('c-pc', 'PC', 'Uncommon Card'),
    catalogueCard('c-rare', 'RARE', 'Rare Card'),
    catalogueCard('c-sr', 'SUPER_RARE', 'Super Rare Card'),
    catalogueCard('c-ur', 'ULTRA_RARE', 'Ultra Rare Card'),
    catalogueCard('c-l', 'LEGENDARY', 'Legendary Card'),
    // The mocked `card.findMany` is typed as the full Card model; the route
    // only reads the CARD_SELECT subset, so the fixture is cast at the seam.
  ] as unknown as Awaited<ReturnType<typeof getPackDrawPool>>['cards'];
}

function post(body?: unknown): Request {
  return new Request('http://localhost/api/packs/purchase', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const RANK = ['COMMON', 'PC', 'RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'];

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
  mockedPackGuard.mockResolvedValue({ allowed: true });
  mockedPool.mockResolvedValue({
    cards: catalogue(),
    source: 'database',
    totalCount: 6,
    notice: null,
  });
});

describe('POST /api/packs/purchase', () => {
  it('requires sign-in before any database work', async () => {
    const res = await POST(post({ packId: 'starter-folio', turnstileToken: 't' }));
    expect(res.status).toBe(401);
    expect(mockedPool).not.toHaveBeenCalled();
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it('rejects invalid JSON and unknown packs', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect(
      (
        await POST(
          new Request('http://localhost/api/packs/purchase', { method: 'POST', body: '{oops' }),
        )
      ).status,
    ).toBe(400);

    const unknown = await POST(post({ packId: 'nope', turnstileToken: 't' }));
    expect(unknown.status).toBe(400);
    const body = (await unknown.json()) as { available: string[] };
    expect(body.available).toContain('starter-folio');
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it('returns the server step-up challenge before catalogue work', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedPackGuard.mockResolvedValueOnce({
      allowed: false,
      status: 428,
      code: 'TURNSTILE_REQUIRED',
      message: 'Complete a quick browser security check to continue.',
    });
    const response = await POST(post({ packId: 'starter-folio' }));
    expect(response.status).toBe(428);
    expect(await response.json()).toEqual(expect.objectContaining({ code: 'TURNSTILE_REQUIRED' }));
    expect(mockedPool).not.toHaveBeenCalled();
  });

  it('reports an empty catalogue as 503 without charging', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedPool.mockResolvedValue({ cards: [], source: 'database', totalCount: 0, notice: null });
    const res = await POST(post({ packId: 'starter-folio' }));
    expect(res.status).toBe(503);
    expect(mockedTransaction).not.toHaveBeenCalled();
  });

  it('reports unaffordable packs as 402', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedPool.mockResolvedValue({
      cards: catalogue(),
      source: 'database',
      totalCount: 6,
      notice: null,
    });
    mockedTransaction.mockImplementation(async (fn: unknown) =>
      (fn as (tx: unknown) => Promise<unknown>)({
        user: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
        card: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      }),
    );
    const res = await POST(post({ packId: 'starter-folio', turnstileToken: 't' }));
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual(expect.objectContaining({ required: 250 }));
  });

  it('sells a pack at 201 with ascending slots, variants and no refund', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedPool.mockResolvedValue({
      cards: catalogue(),
      source: 'database',
      totalCount: 6,
      notice: null,
    });
    const createMany = vi.fn().mockResolvedValue({ count: 5 });
    const purchaseCreate = vi
      .fn()
      .mockResolvedValue({ id: 'p-1', createdAt: new Date('2026-10-08T12:00:00Z') });
    mockedTransaction.mockImplementation(async (fn: unknown) =>
      (fn as (tx: unknown) => Promise<unknown>)({
        user: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue({}),
          findUnique: vi.fn().mockResolvedValue({ coins: 750 }),
        },
        userCard: { findMany: vi.fn().mockResolvedValue([]), createMany },
        card: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        packPurchase: { create: purchaseCreate },
      }),
    );

    const res = await POST(post({ packId: 'starter-folio', turnstileToken: 't' }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      purchaseId: string;
      cost: number;
      refundedCoins: number;
      coinsRemaining: number;
      downgraded: boolean;
      slots: Array<{
        slot: number;
        duplicate: boolean;
        rolledRarity: string;
        variant: { isFullArt: boolean; isShiny: boolean };
        card: { id: string; extract?: string } | null;
      }>;
    };
    expect(body.purchaseId).toBe('p-1');
    expect(body.cost).toBe(250);
    expect(body.refundedCoins).toBe(0);
    expect(body.coinsRemaining).toBe(750);
    expect(body.slots).toHaveLength(5);
    // Every awarded card came from the bounded database draw pool.
    expect(body.slots.every((slot) => slot.card?.id !== 'fresh-card')).toBe(true);
    // Ascending reveal: ranks never descend.
    const ranks = body.slots.map((slot) => RANK.indexOf(slot.rolledRarity));
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    // Every slot carries a variant treatment and a granted card.
    for (const slot of body.slots) {
      expect(slot.duplicate).toBe(false);
      expect(slot.card).not.toBeNull();
      expect(slot.card?.extract).toMatch(/opening paragraph\.$/);
      expect(typeof slot.variant.isFullArt).toBe('boolean');
      expect(typeof slot.variant.isShiny).toBe('boolean');
    }
    // Grants persist the rolled treatments per copy.
    expect(createMany).toHaveBeenCalledTimes(1);
    const granted = createMany.mock.calls[0]?.[0].data as Array<{
      userId: string;
      cardId: string;
      isFullArt: boolean;
      isShiny: boolean;
    }>;
    expect(granted).toHaveLength(5);
    expect(granted[0]).toEqual(expect.objectContaining({ userId: 'u-1' }));
    // Purchase record carries the server-minted seed and pack id.
    expect(purchaseCreate).toHaveBeenCalledTimes(1);
    const record = purchaseCreate.mock.calls[0]?.[0].data as {
      packId: string;
      seed: string;
      cost: number;
    };
    expect(record.packId).toBe('starter-folio');
    expect(typeof record.seed).toBe('string');
    expect(record.seed.length).toBeGreaterThan(0);
  });

  it('grants new instances for already-owned cards with no refund', async () => {
    mockedUserId.mockResolvedValue('u-1');
    // A five-card pool the player fully owns: every slot still grants.
    const owned = catalogue().slice(0, 5);
    mockedPool.mockResolvedValue({ cards: owned, source: 'database', totalCount: 5, notice: null });
    const createMany = vi.fn().mockResolvedValue({ count: 5 });
    mockedTransaction.mockImplementation(async (fn: unknown) =>
      (fn as (tx: unknown) => Promise<unknown>)({
        user: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue({}),
          findUnique: vi.fn().mockResolvedValue({ coins: 750 }),
        },
        userCard: {
          findMany: vi.fn().mockResolvedValue(owned.map((card) => ({ cardId: card.id }))),
          createMany,
        },
        card: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        packPurchase: {
          create: vi.fn().mockResolvedValue({ id: 'p-2', createdAt: new Date() }),
        },
      }),
    );

    const res = await POST(post({ packId: 'starter-folio', turnstileToken: 't' }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      refundedCoins: number;
      granted: number;
      duplicates: number;
      slots: Array<{
        duplicate: boolean;
        refundedCoins: number;
        card: { id: string } | null;
        variant: { isFullArt: boolean; isShiny: boolean };
      }>;
    };
    // All five slots grant fresh instances; nothing refunds.
    expect(body.refundedCoins).toBe(0);
    expect(body.granted).toBe(5);
    expect(body.duplicates).toBe(0);
    expect(body.slots.every((slot) => !slot.duplicate)).toBe(true);
    expect(body.slots.every((slot) => slot.card !== null)).toBe(true);
    expect(body.slots.every((slot) => slot.refundedCoins === 0)).toBe(true);
    // One row per slot, each carrying its rolled treatment.
    expect(createMany).toHaveBeenCalledTimes(1);
    const rows = createMany.mock.calls[0]?.[0].data as Array<{
      userId: string;
      cardId: string;
      isFullArt: boolean;
      isShiny: boolean;
    }>;
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((row) => row.cardId)).size).toBe(5);
  });

  describe('spend guard and failure paths', () => {
    function okTransaction(overrides: { updateMany?: ReturnType<typeof vi.fn> } = {}) {
      const updateMany = overrides.updateMany ?? vi.fn().mockResolvedValue({ count: 1 });
      const createMany = vi.fn().mockResolvedValue({ count: 5 });
      const purchaseCreate = vi.fn().mockResolvedValue({ id: 'p-3', createdAt: new Date() });
      mockedTransaction.mockImplementation(async (fn: unknown) =>
        (fn as (tx: unknown) => Promise<unknown>)({
          user: {
            updateMany,
            update: vi.fn().mockResolvedValue({}),
            findUnique: vi.fn().mockResolvedValue({ coins: 0 }),
          },
          userCard: { findMany: vi.fn().mockResolvedValue([]), createMany },
          card: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
          packPurchase: { create: purchaseCreate },
        }),
      );
      return { updateMany, createMany, purchaseCreate };
    }

    it('debits only while the balance still covers the price, before granting', async () => {
      mockedUserId.mockResolvedValue('u-1');
      const { updateMany, createMany, purchaseCreate } = okTransaction();
      expect((await POST(post({ packId: 'starter-folio' }))).status).toBe(201);
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: 'u-1', coins: { gte: 250 } },
        data: {
          coins: { decrement: 250 },
          coinReason: expect.stringMatching(/^pack:/),
          packsOpened: { increment: 1 },
        },
      });
      expect(updateMany.mock.invocationCallOrder[0]!).toBeLessThan(
        createMany.mock.invocationCallOrder[0]!,
      );
      expect(purchaseCreate.mock.calls[0]?.[0].data).toEqual(
        expect.objectContaining({ userId: 'u-1', cost: 250, refunded: 0 }),
      );
    });

    it('grants nothing and records nothing when the debit loses a race', async () => {
      mockedUserId.mockResolvedValue('u-1');
      const { createMany, purchaseCreate } = okTransaction({
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      });
      expect((await POST(post({ packId: 'starter-folio' }))).status).toBe(402);
      expect(createMany).not.toHaveBeenCalled();
      expect(purchaseCreate).not.toHaveBeenCalled();
    });

    it('never takes the seed from the request body', async () => {
      mockedUserId.mockResolvedValue('u-1');
      const { purchaseCreate } = okTransaction();
      const response = await POST(post({ packId: 'starter-folio', seed: 'chosen-by-client' }));
      expect(response.status).toBe(201);
      const record = purchaseCreate.mock.calls[0]?.[0].data as { seed: string };
      expect(record.seed).not.toBe('chosen-by-client');
      expect(((await response.json()) as { seed: string }).seed).toBe(record.seed);
    });

    it('passes the player and only a string token to the burst guard', async () => {
      mockedUserId.mockResolvedValue('u-1');
      okTransaction();
      await POST(post({ packId: 'starter-folio', turnstileToken: 'token-1' }));
      expect(mockedPackGuard).toHaveBeenLastCalledWith(
        expect.objectContaining({ userId: 'u-1', token: 'token-1' }),
      );
      await POST(post({ packId: 'starter-folio', turnstileToken: 42 }));
      expect(mockedPackGuard).toHaveBeenLastCalledWith(expect.objectContaining({ token: null }));
    });

    it.each([
      [429, 'PACK_RATE_LIMITED'],
      [403, 'TURNSTILE_FAILED'],
      [503, 'TURNSTILE_UNAVAILABLE'],
    ] as const)('answers a %i %s guard refusal without charging', async (status, code) => {
      mockedUserId.mockResolvedValue('u-1');
      mockedPackGuard.mockResolvedValueOnce({ allowed: false, status, code, message: 'No.' });
      const response = await POST(post({ packId: 'starter-folio' }));
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual(expect.objectContaining({ code }));
      expect(mockedTransaction).not.toHaveBeenCalled();
    });

    it('answers 500 "not charged" when the transaction rolls back', async () => {
      mockedUserId.mockResolvedValue('u-1');
      mockedTransaction.mockRejectedValueOnce(new Error('seed collision'));
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const response = await POST(post({ packId: 'starter-folio' }));
      expect(response.status).toBe(500);
      expect(((await response.json()) as { error: string }).error).toContain(
        'You have not been charged',
      );
      log.mockRestore();
    });
  });
});
