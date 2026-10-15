import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  rows: vi.fn(),
  raw: vi.fn(),
  remove: vi.fn(),
  update: vi.fn(),
  owner: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: m.raw,
    userCard: { findMany: m.rows, deleteMany: m.remove },
    user: { update: m.update, findUniqueOrThrow: m.owner },
  };
  return { prisma: { $transaction: vi.fn((run) => run(tx)) } };
});
import { bulkCollectionAction, collectionLocks } from './collection-tools';
beforeEach(() => {
  vi.resetAllMocks();
  m.raw.mockResolvedValue([]);
  m.owner.mockResolvedValue({ coins: 11 });
});
it('skips protected, transferred and missing copies and credits only actual deletions', async () => {
  m.rows.mockResolvedValue([
    { id: 'free', isFavorite: false, inAuction: false },
    { id: 'starred', isFavorite: true, inAuction: false },
    { id: 'escrow', isFavorite: false, inAuction: true },
    { id: 'battle', isFavorite: false, inAuction: false },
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
    data: { coins: { increment: 1 } },
  });
});
it('does not credit a replay after copies were already deleted', async () => {
  m.rows.mockResolvedValue([]);
  m.remove.mockResolvedValue({ count: 0 });
  expect((await bulkCollectionAction('owner', ['gone'], 'discard')).coinsCredited).toBe(0);
  expect(m.update).not.toHaveBeenCalled();
});
it('includes auctions, pending trades, ready rooms, tactical duels and reference matches in batch lock queries', async () => {
  await collectionLocks({ $queryRaw: m.raw } as never, ['copy']);
  const sql = m.raw.mock.calls[0]![0];
  for (const table of [
    'auctions',
    'trade_cards',
    'room_members',
    'tactical_duels',
    'wiki_battles',
    'wiki_parties',
  ])
    expect(sql.strings.join('')).toContain(table);
  expect(sql.values).toContain('copy');
});
