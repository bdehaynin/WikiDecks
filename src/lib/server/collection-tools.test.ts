import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  rows: vi.fn(),
  raw: vi.fn(),
  remove: vi.fn(),
  update: vi.fn(),
  owner: vi.fn(),
  updateCopies: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: m.raw,
    userCard: { findMany: m.rows, deleteMany: m.remove, updateMany: m.updateCopies },
    user: {
      findUnique: vi.fn(async () => ({ showcaseCards: ['pinned'] })),
      update: m.update,
      findUniqueOrThrow: m.owner,
    },
  };
  return { prisma: { $transaction: vi.fn((run) => run(tx)) } };
});
import { bulkCollectionAction, collectionLocks, favoriteCollectionCopy } from './collection-tools';
beforeEach(() => {
  vi.resetAllMocks();
  m.raw.mockResolvedValue([]);
  m.owner.mockResolvedValue({ coins: 11 });
});
it('skips protected, transferred and missing copies and credits only actual deletions', async () => {
  m.rows.mockResolvedValue([
    { id: 'free', isFavorite: false, inAuction: false, card: { rarity: 'COMMON' } },
    { id: 'starred', isFavorite: true, inAuction: false, card: { rarity: 'LEGENDARY' } },
    { id: 'escrow', isFavorite: false, inAuction: true, card: { rarity: 'RARE' } },
    { id: 'battle', isFavorite: false, inAuction: false, card: { rarity: 'RARE' } },
  ]);
  m.raw
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ userCardId: 'battle', reason: 'Active battle' }]);
  m.remove.mockResolvedValue({ count: 1 });
  expect(
    await bulkCollectionAction(
      'owner',
      ['free', 'starred', 'escrow', 'battle', 'someone-elses-copy'],
      'discard',
    ),
  ).toEqual({ updated: 1, skipped: 4, coinsCredited: 1, coins: 11 });
  expect(m.remove).toHaveBeenCalledWith({
    where: { userId: 'owner', id: { in: ['free'] }, isFavorite: false, inAuction: false },
  });
  expect(m.update).toHaveBeenCalledWith({
    where: { id: 'owner' },
    data: { coins: { increment: 1 }, coinReason: expect.stringMatching(/^recycle/) },
  });
});
it('pays each discarded copy by its rarity', async () => {
  m.rows.mockResolvedValue([
    { id: 'a', isFavorite: false, inAuction: false, card: { rarity: 'SUPER_RARE' } },
    { id: 'b', isFavorite: false, inAuction: false, card: { rarity: 'ULTRA_RARE' } },
  ]);
  m.raw.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  m.remove.mockResolvedValue({ count: 2 });
  expect((await bulkCollectionAction('owner', ['a', 'b'], 'discard')).coinsCredited).toBe(33);
  expect(m.update).toHaveBeenCalledWith({
    where: { id: 'owner' },
    data: { coins: { increment: 33 }, coinReason: expect.stringMatching(/^recycle/) },
  });
});
it('does not credit a replay after copies were already deleted', async () => {
  m.rows.mockResolvedValue([]);
  m.remove.mockResolvedValue({ count: 0 });
  expect((await bulkCollectionAction('owner', ['gone'], 'discard')).coinsCredited).toBe(0);
  expect(m.update).not.toHaveBeenCalled();
});
it('includes auctions, pending trades, battles and group battles in batch lock queries', async () => {
  await collectionLocks({ $queryRaw: m.raw } as never, ['copy']);
  const sql = m.raw.mock.calls[0]![0];
  for (const table of ['auctions', 'trade_cards', 'wiki_battles', 'wiki_parties'])
    expect(sql.strings.join('')).toContain(table);
  expect(sql.values).toContain('copy');
});

it('does not favorite an auction copy or a copy committed to a trade or battle', async () => {
  m.rows.mockResolvedValue([{ id: 'escrow', inAuction: true }]);
  expect(await favoriteCollectionCopy('owner', 'escrow', true)).toEqual({ kind: 'locked' });
  expect(m.updateCopies).not.toHaveBeenCalled();
  m.rows.mockResolvedValue([{ id: 'battle', inAuction: false }]);
  m.raw
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ userCardId: 'battle', reason: 'Active battle' }]);
  expect(await favoriteCollectionCopy('owner', 'battle', true)).toEqual({ kind: 'locked' });
  expect(m.updateCopies).not.toHaveBeenCalled();
});

it('favorites an available owned copy only after acquiring its row lock', async () => {
  m.rows.mockResolvedValue([{ id: 'free', inAuction: false }]);
  m.updateCopies.mockResolvedValue({ count: 1 });
  expect(await favoriteCollectionCopy('owner', 'free', true)).toEqual({ kind: 'ok' });
  expect(m.updateCopies).toHaveBeenCalledWith({
    where: { userId: 'owner', id: 'free', inAuction: false },
    data: { isFavorite: true },
  });
  expect(m.raw.mock.invocationCallOrder[0]).toBeLessThan(m.rows.mock.invocationCallOrder[0]!);
  expect(m.raw.mock.calls[0]![0].strings.join('')).toContain('FOR UPDATE');
});

it('does not expose or change missing and unowned copies', async () => {
  m.rows.mockResolvedValue([]);
  expect(await favoriteCollectionCopy('owner', 'missing', true)).toEqual({ kind: 'not_found' });
  expect(m.rows).toHaveBeenCalledWith({
    where: { userId: 'owner', id: 'missing' },
    select: { id: true, inAuction: true },
  });
  expect(m.updateCopies).not.toHaveBeenCalled();
});

it('bulk favorites skip escrow and other commitments while unfavorite remains available', async () => {
  m.rows.mockResolvedValue([
    { id: 'free', inAuction: false },
    { id: 'escrow', inAuction: true },
    { id: 'trade', inAuction: false },
  ]);
  m.raw
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ userCardId: 'trade', reason: 'Pending trade' }]);
  m.updateCopies.mockResolvedValue({ count: 1 });
  expect(
    await bulkCollectionAction('owner', ['free', 'escrow', 'trade'], 'favorite'),
  ).toMatchObject({ updated: 1, skipped: 2 });
  expect(m.updateCopies).toHaveBeenLastCalledWith({
    where: { userId: 'owner', id: { in: ['free'] }, inAuction: false },
    data: { isFavorite: true },
  });
  m.updateCopies.mockResolvedValue({ count: 3 });
  expect(
    await bulkCollectionAction('owner', ['free', 'escrow', 'trade'], 'unfavorite'),
  ).toMatchObject({ updated: 3, skipped: 0 });
  expect(m.updateCopies).toHaveBeenLastCalledWith({
    where: { userId: 'owner', id: { in: ['free', 'escrow', 'trade'] } },
    data: { isFavorite: false },
  });
});
