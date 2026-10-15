/** Prisma 7 can surface commit conflicts directly from its PostgreSQL adapter. */
export function isTransactionConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const value = error as { code?: unknown; name?: unknown; cause?: unknown; meta?: unknown };
  if (value.code === 'P2034') return true;
  if (
    value.name === 'DriverAdapterError' &&
    typeof value.cause === 'object' &&
    value.cause !== null
  ) {
    return (value.cause as { kind?: unknown }).kind === 'TransactionWriteConflict';
  }
  if (value.code === 'P2010' && typeof value.meta === 'object' && value.meta !== null) {
    const code = (value.meta as { code?: unknown }).code;
    return code === '40001' || code === '40P01';
  }
  return false;
}
