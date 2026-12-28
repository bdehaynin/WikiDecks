import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cachedBoard, clearLeaderboardCache } from './board-cache';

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
