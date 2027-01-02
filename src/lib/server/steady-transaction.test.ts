import { beforeEach, describe, expect, it, vi } from 'vitest';

const { transaction } = vi.hoisted(() => ({ transaction: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: transaction } }));

import { steadyTransaction } from './steady-transaction';

const deadlock = Object.assign(new Error('deadlock detected'), { code: 'P2034' });

describe('steadyTransaction', () => {
  beforeEach(() => transaction.mockReset());

  it('starts over when PostgreSQL undid the transaction for colliding with another', async () => {
    transaction.mockRejectedValueOnce(deadlock).mockResolvedValueOnce('opened');
    const run = vi.fn();
    await expect(steadyTransaction(run, { timeout: 15_000 })).resolves.toBe('opened');
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenLastCalledWith(run, { timeout: 15_000 });
  });

  it('never repeats another failure', async () => {
    transaction.mockRejectedValueOnce(Object.assign(new Error('taken'), { code: 'P2002' }));
    await expect(steadyTransaction(vi.fn())).rejects.toThrow('taken');
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
