import { describe, expect, it } from 'vitest';

import { buildFirstStepsView, planFirstStepClaim, type FirstStepsProgress } from './first-steps';

const now = new Date('2026-12-16T00:00:00Z');
const createdAt = new Date('2026-12-10T00:00:00Z');
const none: FirstStepsProgress = {
  open_pack: false,
  favorite_card: false,
  join_guild: false,
  win_battle: false,
};
const all: FirstStepsProgress = {
  open_pack: true,
  favorite_card: true,
  join_guild: true,
  win_battle: true,
};

describe('first steps', () => {
  it('shows progress to a newcomer', () => {
    const view = buildFirstStepsView({
      progress: { ...none, open_pack: true },
      claimed: [],
      dismissed: false,
      createdAt,
      now,
    });
    expect(view.visible).toBe(true);
    expect(view.doneCount).toBe(1);
    expect(view.steps[0]).toMatchObject({ id: 'open_pack', done: true, claimed: false });
  });

  it('hides when dismissed, fully paid or past the newcomer window', () => {
    const base = { progress: all, createdAt, now };
    expect(buildFirstStepsView({ ...base, claimed: [], dismissed: true }).visible).toBe(false);
    expect(
      buildFirstStepsView({
        ...base,
        claimed: ['open_pack', 'favorite_card', 'join_guild', 'win_battle', 'all_done'],
        dismissed: false,
      }).visible,
    ).toBe(false);
    expect(
      buildFirstStepsView({
        ...base,
        claimed: [],
        dismissed: false,
        createdAt: new Date('2026-10-01T00:00:00Z'),
      }).visible,
    ).toBe(false);
  });

  it('pays a done step once, and the bonus with the last one', () => {
    const base = { createdAt, now };
    expect(planFirstStepClaim('win_battle', { ...base, progress: none, claimed: [] })).toEqual({
      ok: false,
      reason: 'NOT_DONE',
    });
    expect(
      planFirstStepClaim('open_pack', { ...base, progress: all, claimed: ['open_pack'] }),
    ).toEqual({ ok: false, reason: 'ALREADY_CLAIMED' });
    expect(planFirstStepClaim('open_pack', { ...base, progress: all, claimed: [] })).toEqual({
      ok: true,
      coins: 25,
      claims: ['open_pack'],
    });
    expect(
      planFirstStepClaim('win_battle', {
        ...base,
        progress: all,
        claimed: ['open_pack', 'favorite_card', 'join_guild'],
      }),
    ).toEqual({ ok: true, coins: 75, claims: ['win_battle', 'all_done'] });
    // Having left the guild since does not lose the bonus.
    expect(
      planFirstStepClaim('win_battle', {
        ...base,
        progress: { ...all, join_guild: false },
        claimed: ['open_pack', 'favorite_card', 'join_guild'],
      }),
    ).toMatchObject({ ok: true, coins: 75 });
  });
});
