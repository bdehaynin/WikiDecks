import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cachedBoard, clearLeaderboardCache } from './board-cache';

describe('cachedBoard', () => {
  let clock = 0;
  beforeEach(() => {
    clearLeaderboardCache();
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
  });
  afterEach(() => vi.restoreAllMocks());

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

  it('keeps a slow board longer, so that it never fills the database', async () => {
    const compute = vi.fn(async () => {
      clock += 3_000;
      return 1;
    });
    await cachedBoard('fame', 0, 60_000, compute);
    await cachedBoard('fame', 179_999, 60_000, compute);
    expect(compute).toHaveBeenCalledTimes(1);
    await cachedBoard('fame', 180_000, 60_000, compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('does not keep a failure', async () => {
    await expect(
      cachedBoard('week', 0, 100, () => Promise.reject(new Error('x'))),
    ).rejects.toThrow();
    await expect(cachedBoard('week', 1, 100, async () => 2)).resolves.toBe(2);
  });
});
