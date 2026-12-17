/**
 * lib/server/battle-record.test.ts
 * ---------------------------------------------------------------------------
 * The win record behind battle achievements and the Hall of Fame counts
 * legacy duels, tactical duels, scored wiki battles and group battle wins,
 * newest first.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  duel: { count: vi.fn(), findMany: vi.fn() },
  tacticalDuel: { count: vi.fn(), findMany: vi.fn() },
  $queryRaw: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));

import {
  collectBattleRecord,
  mergeRecentOutcomes,
  SCORED_GROUP_ROOMS_SQL,
  SCORED_WIKI_BATTLE_SQL,
} from './battle-record';

const at = (iso: string) => new Date(iso);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('mergeRecentOutcomes', () => {
  it('interleaves every system by time, newest first, and caps the list', () => {
    expect(
      mergeRecentOutcomes(
        [
          [{ at: at('2026-12-01T00:00:00Z'), won: false }],
          [
            { at: at('2026-12-15T00:00:00Z'), won: true },
            { at: at('2026-12-10T00:00:00Z'), won: true },
          ],
        ],
        2,
      ),
    ).toEqual([true, true]);
    expect(
      mergeRecentOutcomes([
        [{ at: at('2026-12-01T00:00:00Z'), won: false }],
        [{ at: at('2026-12-15T00:00:00Z'), won: true }],
      ]),
    ).toEqual([true, false]);
  });
});

describe('SCORED_WIKI_BATTLE_SQL', () => {
  it('leaves out forfeits before the first attack, as the battle points do', () => {
    const sql = SCORED_WIKI_BATTLE_SQL.sql;
    expect(sql).toMatch(/status = 'completed'/);
    expect(sql).toMatch(/state->>'winnerId' IS NOT NULL/);
    expect(sql).toMatch(/state->>'reason' = 'forfeit'/);
    expect(sql).toMatch(/jsonb_array_length/);
  });
});

describe('collectBattleRecord', () => {
  it('adds wiki battle wins to legacy and tactical wins and streaks across them', async () => {
    prismaMock.duel.count.mockResolvedValue(1);
    prismaMock.duel.findMany.mockResolvedValue([
      { winnerId: 'other', createdAt: at('2026-11-01T00:00:00Z') },
    ]);
    prismaMock.tacticalDuel.count.mockResolvedValue(2);
    prismaMock.tacticalDuel.findMany.mockResolvedValue([
      { winnerId: 'me', resolvedAt: null, updatedAt: at('2026-12-05T00:00:00Z') },
    ]);
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ wins: 3 }])
      .mockResolvedValueOnce([
        { winnerId: 'me', at: at('2026-12-16T00:00:00Z') },
        { winnerId: 'me', at: at('2026-12-14T00:00:00Z') },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ wins: 0 }]);

    const record = await collectBattleRecord('me');

    expect(record.wins).toBe(6);
    expect(record.recent).toEqual([true, true, true, false]);
  });

  it('counts topping a group battle as a win and a lower seat as a loss', async () => {
    prismaMock.duel.count.mockResolvedValue(0);
    prismaMock.duel.findMany.mockResolvedValue([]);
    prismaMock.tacticalDuel.count.mockResolvedValue(0);
    prismaMock.tacticalDuel.findMany.mockResolvedValue([]);
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ wins: 1 }])
      .mockResolvedValueOnce([{ winnerId: 'me', at: at('2026-12-10T00:00:00Z') }])
      .mockResolvedValueOnce([
        { won: true, at: at('2026-12-17T00:00:00Z') },
        { won: false, at: at('2026-12-12T00:00:00Z') },
      ])
      .mockResolvedValueOnce([{ wins: 1 }]);

    const record = await collectBattleRecord('me');

    expect(record.wins).toBe(2);
    expect(record.recent).toEqual([true, false, true]);
  });
});

describe('SCORED_GROUP_ROOMS_SQL', () => {
  it('only keeps completed rooms where someone scored', () => {
    const sql = SCORED_GROUP_ROOMS_SQL.sql;
    expect(sql).toMatch(/r\.status = 'COMPLETED'/);
    expect(sql).toMatch(/HAVING MAX\(m\.score\) > 0/);
  });
});
