/**
 * lib/server/guest-pack-claim.test.ts
 * ---------------------------------------------------------------------------
 * A visitor's first pack goes to their new account: once, counted among the
 * ten starting packs, and never in the way of the sign-up itself.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  updatePack: vi.fn(),
  findPack: vi.fn(),
  findCards: vi.fn(),
  updateCards: vi.fn(),
  updateUser: vi.fn(),
  creditSource: vi.fn(),
  createCopies: vi.fn(),
  recordPackOpening: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: db.transaction } }));
vi.mock('@/lib/server/guild-activity', () => ({ recordPackOpening: db.recordPackOpening }));

import { claimGuestPack, claimGuestPackFromCookies, hashGuestPackToken } from './guest-pack-claim';

const TOKEN = 'b'.repeat(43);
const NOW = new Date('2027-01-11T12:00:00Z');
const tx = {
  guestPack: { updateMany: db.updatePack, findUniqueOrThrow: db.findPack },
  card: { findMany: db.findCards, updateMany: db.updateCards },
  user: { update: db.updateUser, updateMany: db.creditSource },
  userCard: { createMany: db.createCopies },
};

beforeEach(() => {
  vi.resetAllMocks();
  db.transaction.mockImplementation((work: (client: typeof tx) => unknown) => work(tx));
  db.updatePack.mockResolvedValue({ count: 1 });
  db.findPack.mockResolvedValue({ cardIds: ['c1', 'c2', 'c3'], shiny: [false, true, false] });
  db.findCards.mockResolvedValue([{ id: 'c3' }, { id: 'c1' }, { id: 'c2' }]);
});

describe('claimGuestPack', () => {
  it('gives the same cards, shiny ones included, and leaves nine packs', async () => {
    expect(await claimGuestPack('u-1', TOKEN, NOW)).toBe(3);
    const { data } = db.createCopies.mock.calls[0]![0] as {
      data: { userId: string; cardId: string; isShiny: boolean }[];
    };
    expect(data.map((copy) => [copy.userId, copy.cardId, copy.isShiny])).toEqual([
      ['u-1', 'c1', false],
      ['u-1', 'c2', true],
      ['u-1', 'c3', false],
    ]);
    expect(db.updateUser).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { freeBoosters: 9, lastPackRefillAt: NOW, packsOpened: { increment: 1 } },
    });
    expect(db.recordPackOpening).toHaveBeenCalledWith(tx, 'u-1', 'guest');
  });

  it('credits the link that brought the first pack, unless the sign-up names another', async () => {
    db.findPack.mockResolvedValue({ cardIds: ['c1'], shiny: [false], source: 'link:rarran' });
    await claimGuestPack('u-1', TOKEN, NOW);
    expect(db.creditSource).toHaveBeenCalledWith({
      where: { id: 'u-1', signupSource: 'direct' },
      data: { signupSource: 'link:rarran' },
    });
  });

  it.each([null, 'direct'])('has nothing to credit when the pack came from %s', async (source) => {
    db.findPack.mockResolvedValue({ cardIds: ['c1'], shiny: [false], source });
    expect(await claimGuestPack('u-1', TOKEN, NOW)).toBe(1);
    expect(db.creditSource).not.toHaveBeenCalled();
  });

  it('looks the pack up by hash, unclaimed and at most 30 days old', async () => {
    await claimGuestPack('u-1', TOKEN, NOW);
    expect(db.updatePack).toHaveBeenCalledWith({
      where: {
        tokenHash: hashGuestPackToken(TOKEN),
        claimedAt: null,
        createdAt: { gt: new Date('2026-12-12T12:00:00Z') },
      },
      data: { claimedAt: NOW },
    });
  });

  it('gives nothing when the pack was already claimed or is too old', async () => {
    db.updatePack.mockResolvedValue({ count: 0 });
    expect(await claimGuestPack('u-2', TOKEN, NOW)).toBe(0);
    expect(db.createCopies).not.toHaveBeenCalled();
    expect(db.updateUser).not.toHaveBeenCalled();
  });

  it('leaves out a card that is no longer in the catalogue', async () => {
    db.findCards.mockResolvedValue([{ id: 'c1' }, { id: 'c3' }]);
    expect(await claimGuestPack('u-1', TOKEN, NOW)).toBe(2);
  });

  it('never opens the database without a token', async () => {
    expect(await claimGuestPack('u-1', null)).toBe(0);
    expect(await claimGuestPack('u-1', 'nonsense')).toBe(0);
    expect(await claimGuestPackFromCookies('u-1')).toBe(0);
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('tries again when the first try is cut short, with more than the usual 5 seconds', async () => {
    db.transaction.mockRejectedValueOnce(Object.assign(new Error('expired'), { code: 'P2028' }));
    expect(await claimGuestPack('u-1', TOKEN, NOW)).toBe(3);
    expect(db.transaction).toHaveBeenCalledTimes(2);
    expect(db.transaction.mock.calls[0]![1]).toEqual({ timeout: 15_000 });
    expect(db.createCopies).toHaveBeenCalledTimes(1);
  });

  it('does not fail the sign-up when the database does', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.transaction.mockRejectedValue(new Error('down'));
    expect(await claimGuestPack('u-1', TOKEN, NOW)).toBe(0);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
