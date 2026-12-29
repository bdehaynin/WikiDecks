import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findMany } } }));

import { forgetSuspended, isSuspendedNow, SUSPENDED_CACHE_MS } from './suspended-now';

beforeEach(() => {
  vi.useFakeTimers();
  findMany.mockReset();
  forgetSuspended();
});
afterEach(() => {
  vi.useRealTimers();
});

it('asks the database once for many requests, and again after a few seconds', async () => {
  findMany.mockResolvedValue([{ id: 'bad' }]);
  expect(await Promise.all([isSuspendedNow('bad'), isSuspendedNow('good')])).toEqual([true, false]);
  await isSuspendedNow('good');
  expect(findMany).toHaveBeenCalledTimes(1);
  findMany.mockResolvedValue([]);
  vi.advanceTimersByTime(SUSPENDED_CACHE_MS);
  expect(await isSuspendedNow('bad')).toBe(false);
  expect(findMany).toHaveBeenCalledTimes(2);
});

it('keeps its last answer when the database is unreachable', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  findMany.mockResolvedValue([{ id: 'bad' }]);
  await isSuspendedNow('bad');
  forgetSuspended();
  findMany.mockRejectedValue(new Error('down'));
  expect(await isSuspendedNow('bad')).toBe(true);
  expect(await isSuspendedNow('good')).toBe(false);
});
