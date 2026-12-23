import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ guilds: vi.fn(), players: vi.fn(), contest: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./guild-weekly', () => ({ settleGuildWeek: mocks.guilds }));
vi.mock('./player-weekly', () => ({ settlePlayerWeek: mocks.players }));
vi.mock('./contests', () => ({ settleContestWeek: mocks.contest }));

import { settleWeeklyPayouts } from './weekly-payouts';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guilds.mockResolvedValue({ week: 'w' });
  mocks.players.mockResolvedValue({ week: 'w' });
  mocks.contest.mockResolvedValue({ week: 'w' });
});

describe('settleWeeklyPayouts', () => {
  it('settles the three boards for the same moment', async () => {
    expect(await settleWeeklyPayouts(5)).toMatchObject({ failed: false });
    for (const settle of Object.values(mocks)) expect(settle).toHaveBeenCalledWith(5);
  });

  it('still pays players and the contest when the guild step fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.guilds.mockRejectedValue(new Error('down'));
    const { failed, results } = await settleWeeklyPayouts();
    expect(failed).toBe(true);
    expect(results).toMatchObject({ players: { week: 'w' }, contest: { week: 'w' } });
  });
});
