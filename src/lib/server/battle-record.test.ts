/**
 * lib/server/battle-record.test.ts
 * ---------------------------------------------------------------------------
 * The win record behind battle achievements, the profile and the Hall of Fame.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({ $queryRaw: vi.fn() }));

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));

import { collectBattleRecord, collectBattleTotals } from './battle-record';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('collectBattleRecord', () => {
  it('counts wins and lists the latest outcomes, newest first', async () => {
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ wins: 3 }])
      .mockResolvedValueOnce([{ winnerId: 'me' }, { winnerId: 'other' }, { winnerId: 'me' }]);

    expect(await collectBattleRecord('me')).toEqual({ wins: 3, recent: [true, false, true] });
  });
});

describe('collectBattleTotals', () => {
  it('counts a win on the same terms as the Hall of Fame', async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([{ played: 4, won: 2 }]);

    expect(await collectBattleTotals('me')).toEqual({ played: 4, won: 2 });

    const query = prismaMock.$queryRaw.mock.calls[0]?.[0] as { sql: string };
    expect(query.sql).toContain('"scoredWinnerId"');
    // Reading each battle's state is what made this slow.
    expect(query.sql).not.toContain('state');
  });

  it('is zero for a player who never fought', async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    expect(await collectBattleTotals('me')).toEqual({ played: 0, won: 0 });
  });
});
