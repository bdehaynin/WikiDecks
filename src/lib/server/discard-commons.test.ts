import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  raw: vi.fn(),
  battles: vi.fn(),
  count: vi.fn(),
  remove: vi.fn(),
  update: vi.fn(),
  owner: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: (run: (tx: unknown) => unknown) =>
      run({
        $queryRaw: mocks.raw,
        tacticalDuel: { findMany: mocks.battles },
        userCard: { count: mocks.count, deleteMany: mocks.remove },
        user: { update: mocks.update, findUnique: mocks.owner },
      }),
  },
}));
import { discardCommonCards, previewCommonDiscard } from './discard-commons';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.raw.mockResolvedValue([]);
  mocks.battles.mockResolvedValue([]);
  mocks.count.mockResolvedValue(3);
  mocks.remove.mockResolvedValue({ count: 3 });
  mocks.update.mockResolvedValue({ coins: 103 });
  mocks.owner.mockResolvedValue({ showcaseCards: [] });
});
describe('common-card discard', () => {
  it('quotes every eligible copy without deleting anything', async () => {
    expect(await previewCommonDiscard('player')).toMatchObject({
      count: 3,
      coinsCredited: 3,
      before: expect.any(String),
    });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.count.mock.calls[0]![0].where).toMatchObject({
      userId: 'player',
      isFavorite: false,
      inAuction: false,
      card: { rarity: 'COMMON' },
      auctions: { none: { status: 'ACTIVE' } },
      tradeCards: { none: { trade: { status: 'PENDING' } } },
      roomSeats: { none: expect.any(Object) },
    });
  });
  it('locks rows before rechecking and credits exactly the deletion count', async () => {
    mocks.battles.mockResolvedValue([
      { challengerDeck: ['battle-copy'], opponentDeck: ['other-copy'] },
    ]);
    mocks.remove.mockResolvedValue({ count: 2 });
    expect(await discardCommonCards('player', new Date('2026-10-13'), 3)).toEqual({
      kind: 'ok',
      discarded: 2,
      coinsCredited: 2,
      coins: 103,
    });
    expect(mocks.raw.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.count.mock.invocationCallOrder[0]!,
    );
    expect(mocks.remove.mock.calls[0]![0].where.id).toEqual({
      notIn: ['battle-copy', 'other-copy'],
    });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'player' },
      data: { coins: { increment: 2 } },
      select: { coins: true },
    });
  });
  it('does not discard more cards than the user confirmed', async () => {
    expect(await discardCommonCards('player', new Date(), 2)).toEqual({ kind: 'changed' });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it('does not pay twice when no eligible copies remain', async () => {
    mocks.count.mockResolvedValue(0);
    mocks.remove.mockResolvedValue({ count: 0 });
    expect(await discardCommonCards('player', new Date(), 3)).toMatchObject({
      discarded: 0,
      coinsCredited: 0,
    });
  });

  it('never discards a copy pinned to the profile showcase', async () => {
    mocks.owner.mockResolvedValue({ showcaseCards: ['pinned', '', 'also-pinned'] });
    await previewCommonDiscard('player');
    expect(mocks.count.mock.calls[0]![0].where.id).toEqual({ notIn: ['pinned', 'also-pinned'] });
  });
  it('starts over when another transaction got in the way', async () => {
    mocks.update.mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'P2034' }));
    expect(await discardCommonCards('player', new Date('2026-10-13'), 3)).toMatchObject({
      kind: 'ok',
      discarded: 3,
    });
    expect(mocks.update).toHaveBeenCalledTimes(2);
  });
});
