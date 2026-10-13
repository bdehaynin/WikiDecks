import { describe, expect, it } from 'vitest';
import { isTransactionConflict } from './transaction-errors';
describe('transaction conflict classification', () => {
  it('recognizes Prisma and the actual adapter commit-error shapes', () => {
    for (const error of [
      { code: 'P2034' },
      { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict' } },
      { code: 'P2010', meta: { code: '40001' } },
      { code: 'P2010', meta: { code: '40P01' } },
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
