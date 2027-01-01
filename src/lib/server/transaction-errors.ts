function isAdapterConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, cause } = error as { name?: unknown; cause?: unknown };
  if (name !== 'DriverAdapterError' || typeof cause !== 'object' || cause === null) return false;
  const { kind, originalCode } = cause as { kind?: unknown; originalCode?: unknown };
  return (
    kind === 'TransactionWriteConflict' || originalCode === '40001' || originalCode === '40P01'
  );
}

/** Prisma 7 can surface commit conflicts directly from its PostgreSQL adapter. */
export function isTransactionConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const value = error as { code?: unknown; meta?: unknown };
  if (value.code === 'P2034') return true;
  if (isAdapterConflict(error)) return true;
  if (value.code === 'P2010' && typeof value.meta === 'object' && value.meta !== null) {
    // Raw queries wrap the adapter's error in `meta` instead of exposing P2034.
    const meta = value.meta as { code?: unknown; driverAdapterError?: unknown };
    return (
      meta.code === '40001' || meta.code === '40P01' || isAdapterConflict(meta.driverAdapterError)
    );
  }
  return false;
}

/** True when PostgreSQL stopped a query at its `statement_timeout`. */
export function tookTooLong(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { message, code, meta, cause } = error as Record<string, unknown>;
  if (code === '57014' || /statement timeout|57014/.test(String(message ?? ''))) return true;
  return /57014/.test(JSON.stringify([meta, cause]) ?? '');
}

/** Tries for a transaction that keeps colliding with others. */
const CONFLICT_ATTEMPTS = 7;
const UNIQUE_ATTEMPTS = 3;
const PAYOUT_ATTEMPTS = 5;
const FIRST_WAIT_MS = 15;
const LONGEST_WAIT_MS = 400;

/**
 * Runs a database-only transaction, starting it over when Postgres undoes it
 * for colliding with another one. The wait before each new try is random and
 * grows: players who collided once would otherwise all come back at the same
 * instant, collide again and be told that their bid or trade failed.
 *
 * `uniqueRace` also restarts after a unique-key error, for transactions where
 * a rival insert turns into an ordinary answer on the second read, and when the
 * row an upsert was about to update has just been deleted (P2025).
 */
export async function retryOnConflict<T>(
  run: () => Promise<T>,
  options: { uniqueRace?: boolean } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const conflict = isTransactionConflict(error);
      const uniqueRace =
        options.uniqueRace === true &&
        typeof error === 'object' &&
        error !== null &&
        ['P2002', 'P2025'].includes(String((error as { code?: unknown }).code));
      if (!conflict && !uniqueRace) throw error;
      if (attempt >= (conflict ? CONFLICT_ATTEMPTS : UNIQUE_ATTEMPTS)) throw error;
      const ceiling = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, Math.random() * ceiling));
    }
  }
}

/** The key is already taken, or the row it points to has just been deleted. */
const RACE_CODES = new Set(['P2002', 'P2003']);

/**
 * Runs a weekly payout, starting over when another tick took the week first or
 * a ranked player deleted their account meanwhile. Payouts stay out of
 * Serializable: they touch every active player, so any coin that moved in the
 * meantime would undo them, and on a busy Monday nobody would be paid.
 */
export async function retryPayout<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      const raced = typeof code === 'string' && RACE_CODES.has(code);
      if (attempt >= PAYOUT_ATTEMPTS || (!raced && !isTransactionConflict(error))) throw error;
    }
  }
}
