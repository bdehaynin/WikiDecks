import { describe, expect, it, vi } from 'vitest';
import { isTransactionConflict, retryOnConflict } from './transaction-errors';
describe('transaction conflict classification', () => {
  it('recognizes Prisma and the actual adapter commit-error shapes', () => {
    for (const error of [
      { code: 'P2034' },
      { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict' } },
      { code: 'P2010', meta: { code: '40001' } },
      { code: 'P2010', meta: { code: '40P01' } },
      // What a raw query really throws with the PostgreSQL adapter.
      {
        code: 'P2010',
        meta: {
          driverAdapterError: {
            name: 'DriverAdapterError',
            cause: { originalCode: '40001', kind: 'TransactionWriteConflict' },
          },
        },
      },
      {
        code: 'P2010',
        meta: {
          driverAdapterError: {
            name: 'DriverAdapterError',
            cause: { originalCode: '40P01', kind: 'postgres' },
          },
        },
      },
    ])
      expect(isTransactionConflict(error)).toBe(true);
  });
  it('does not retry failures based on messages or unrelated database codes', () => {
    for (const error of [
      null,
      'TransactionWriteConflict',
      new Error('TransactionWriteConflict'),
      { code: 'P2002' },
      { name: 'DriverAdapterError', cause: { kind: 'AuthenticationFailed' } },
      { code: 'P2010', meta: { code: '42P01' } },
    ])
      expect(isTransactionConflict(error)).toBe(false);
  });
});

describe('retryOnConflict', () => {
  const conflict = { code: 'P2034' };

  it('starts over until the transaction goes through', async () => {
    const run = vi.fn();
    for (let i = 0; i < 5; i += 1) run.mockRejectedValueOnce(conflict);
    run.mockResolvedValue('done');
    await expect(retryOnConflict(run)).resolves.toBe('done');
    expect(run).toHaveBeenCalledTimes(6);
  });

  it('gives up in the end instead of looping forever', async () => {
    const run = vi.fn().mockRejectedValue(conflict);
    await expect(retryOnConflict(run)).rejects.toBe(conflict);
    expect(run).toHaveBeenCalledTimes(7);
  });

  it('never repeats another failure, and a unique-key error only when asked to', async () => {
    const other = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(retryOnConflict(other)).rejects.toThrow('boom');
    expect(other).toHaveBeenCalledTimes(1);

    const taken = { code: 'P2002' };
    const unique = vi.fn().mockRejectedValue(taken);
    await expect(retryOnConflict(unique)).rejects.toBe(taken);
    expect(unique).toHaveBeenCalledTimes(1);
    await expect(retryOnConflict(unique, { uniqueRace: true })).rejects.toBe(taken);
    expect(unique).toHaveBeenCalledTimes(4);
  });
});
