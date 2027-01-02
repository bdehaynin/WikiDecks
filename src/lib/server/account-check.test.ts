import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const findUnique = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique } } }));

import { lookAtAccount } from './account-check';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('believes the sign-in when the database says nothing, and uses the answer once it is there', async () => {
  const row = { username: 'ada' };
  let end: (_row: object) => void = () => {};
  findUnique.mockReturnValue(new Promise((resolve) => (end = resolve)));
  const first = lookAtAccount('ada');
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await first).toBeNull();
  const second = lookAtAccount('ada');
  await vi.advanceTimersByTimeAsync(0);
  expect(await second).toBeNull();
  end(row);
  await vi.advanceTimersByTimeAsync(0);
  expect((await lookAtAccount('ada'))?.row).toBe(row);
  expect(findUnique).toHaveBeenCalledTimes(1);
});
