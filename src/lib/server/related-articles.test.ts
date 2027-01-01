import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { findMany, transaction } = vi.hoisted(() => ({ findMany: vi.fn(), transaction: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    card: { findMany },
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    $transaction: transaction,
  },
}));

import { relatedDescriptions } from './related-articles';

it('leaves out an article of the same subject, whose description is true as well', async () => {
  findMany.mockResolvedValue([
    { id: 'knife', displayTitle: 'Knife bayonet', categoryKeys: ['bayonets'] },
  ]);
  transaction.mockResolvedValue([
    1,
    [
      { id: 'knife', title: 'Bayonet', description: 'Bladed weapon attached to a firearm' },
      { id: 'knife', title: 'Pugio', description: 'Roman dagger' },
    ],
  ]);
  const related = await relatedDescriptions(['knife']);
  expect(related.get('knife')).toEqual(['Roman dagger']);
});
