import { describe, expect, it } from 'vitest';

import {
  dailyStreakStatus,
  planDailyClaim,
  streakDay,
  type DailyStreakState,
} from './daily-streak';

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);
const fresh: DailyStreakState = { streak: 0, best: 0, lastClaimDate: null, graceUsed: false };

function claimOn(state: DailyStreakState, iso: string) {
  const plan = planDailyClaim(state, day(iso));
  if (!plan.ok) throw new Error('expected a claim');
  return plan;
}

describe('daily streak', () => {
  it('starts at day 1 and grows on consecutive days', () => {
    const first = claimOn(fresh, '2026-12-01');
    expect(first).toMatchObject({ day: 1, reward: 10, usedGrace: false });
    const second = claimOn(first.next, '2026-12-02');
    expect(second).toMatchObject({ day: 2, reward: 10 });
    expect(second.next.streak).toBe(2);
  });

  it('refuses a second check-in the same UTC day', () => {
    const first = claimOn(fresh, '2026-12-01');
    expect(planDailyClaim(first.next, new Date('2026-12-01T23:59:00Z'))).toEqual({
      ok: false,
      reason: 'ALREADY_CLAIMED',
    });
    expect(dailyStreakStatus(first.next, day('2026-12-01'))).toMatchObject({
      claimedToday: true,
      streak: 1,
      nextDay: 2,
    });
  });

  it('forgives one missed day per week, then starts over', () => {
    const d1 = claimOn(fresh, '2026-12-01');
    const d2 = claimOn(d1.next, '2026-12-03');
    expect(d2).toMatchObject({ day: 2, usedGrace: true });
    expect(d2.next.graceUsed).toBe(true);
    const restart = claimOn(d2.next, '2026-12-05');
    expect(restart).toMatchObject({ day: 1, usedGrace: false });
    expect(restart.next).toMatchObject({ streak: 1, best: 2, graceUsed: false });
  });

  it('shows a lapsed streak as 0 and keeps the best', () => {
    const d1 = claimOn(fresh, '2026-12-01');
    expect(dailyStreakStatus(d1.next, day('2026-12-09'))).toMatchObject({
      streak: 0,
      best: 1,
      nextDay: 1,
      nextReward: 10,
    });
  });

  it('pays the big reward on day 7, then the week wraps and grace refreshes', () => {
    let state = fresh;
    let last = claimOn(state, '2026-12-01');
    for (const iso of ['02', '03', '05', '06', '07']) {
      state = last.next;
      last = claimOn(state, `2026-12-${iso}`);
    }
    expect(last).toMatchObject({ day: 6 });
    expect(last.next.graceUsed).toBe(true);
    const seventh = claimOn(last.next, '2026-12-08');
    expect(seventh).toMatchObject({ day: 7, reward: 120 });
    expect(seventh.next.graceUsed).toBe(false);
    expect(claimOn(seventh.next, '2026-12-09')).toMatchObject({ day: 1, reward: 10 });
    expect(streakDay(8)).toBe(1);
  });
});
