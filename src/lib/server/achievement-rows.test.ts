import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACHIEVEMENTS } from '@/lib/achievements';
import { catalogueRowIds } from './achievement-rows';

const tx = { achievement: { findMany: vi.fn(), upsert: vi.fn() } };
const run = (defs: typeof ACHIEVEMENTS) => catalogueRowIds(tx as never, defs);
const first = ACHIEVEMENTS[0]!;
const second = ACHIEVEMENTS[1]!;
const row = (def: typeof first) => ({
  id: `id-${def.code}`,
  code: def.code,
  name: def.name,
  description: def.description,
});

beforeEach(() => {
  vi.resetAllMocks();
  tx.achievement.upsert.mockImplementation(({ where }) => ({ id: `new-${where.code}` }));
});

describe('catalogueRowIds', () => {
  it('writes nothing when the rows are up to date, so players do not wait for each other', async () => {
    tx.achievement.findMany.mockResolvedValue([row(second), row(first)]);
    expect(await run([first, second])).toEqual([`id-${first.code}`, `id-${second.code}`]);
    expect(tx.achievement.upsert).not.toHaveBeenCalled();
  });

  it('writes only the row that is missing or whose text changed', async () => {
    tx.achievement.findMany.mockResolvedValue([{ ...row(first), description: 'Old text' }]);
    expect(await run([first])).toEqual([`new-${first.code}`]);
    tx.achievement.findMany.mockResolvedValue([row(first)]);
    expect(await run([first, second])).toEqual([`id-${first.code}`, `new-${second.code}`]);
    expect(tx.achievement.upsert).toHaveBeenCalledTimes(2);
  });
});
