import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ guilds: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./guild-weekly', () => ({ settleGuildWeek: mocks.guilds }));

import { settleWeeklyPayouts } from './weekly-payouts';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guilds.mockResolvedValue({ week: 'w' });
});

describe('settleWeeklyPayouts', () => {
  it('settles the guild week for the given moment', async () => {
    expect(await settleWeeklyPayouts(5)).toEqual({ failed: false, result: { week: 'w' } });
    expect(mocks.guilds).toHaveBeenCalledWith(5);
  });

  it('reports a failure, so the daily job tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.guilds.mockRejectedValue(new Error('down'));
    expect((await settleWeeklyPayouts()).failed).toBe(true);
  });
});
