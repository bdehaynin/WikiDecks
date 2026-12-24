import { beforeEach, describe, expect, it, vi } from 'vitest';
import { boardRowsFor, cachedBoard, clearLeaderboardCache } from './board-cache';

const ranked = Array.from({ length: 30 }, (_, index) => ({
  userId: `p${index + 1}`,
  rank: index + 1,
}));
const ranks = (rows: { rank: number }[]) => rows.map((row) => row.rank);

describe('boardRowsFor', () => {
  it('shows a visitor the top only', () => {
    expect(ranks(boardRowsFor(ranked, 3, null))).toEqual([1, 2, 3]);
  });

  it('adds the viewer, two neighbours either side, and friends', () => {
    expect(ranks(boardRowsFor(ranked, 3, 'p10', ['p30', 'p2', 'nobody']))).toEqual([
      1, 2, 3, 8, 9, 10, 11, 12, 30,
    ]);
  });

  it('shows the top alone to a viewer who is not ranked', () => {
    expect(ranks(boardRowsFor(ranked, 2, 'stranger'))).toEqual([1, 2]);
  });
});

describe('cachedBoard', () => {
  beforeEach(() => clearLeaderboardCache());

  it('shares one query until its time is up', async () => {
    const compute = vi.fn().mockResolvedValue(1);
    await Promise.all([
      cachedBoard('week', 0, 100, compute),
      cachedBoard('week', 0, 100, compute),
      cachedBoard('week', 99, 100, compute),
    ]);
    expect(compute).toHaveBeenCalledTimes(1);
    await cachedBoard('week', 100, 100, compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('does not keep a failure', async () => {
    await expect(
      cachedBoard('week', 0, 100, () => Promise.reject(new Error('x'))),
    ).rejects.toThrow();
    await expect(cachedBoard('week', 1, 100, async () => 2)).resolves.toBe(2);
  });
});
