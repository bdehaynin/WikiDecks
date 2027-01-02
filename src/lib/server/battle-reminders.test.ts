import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/lib/server/web-push', () => ({ sendWebPush: vi.fn() }));

import { battleReminderDue, battleReminderPush } from './battle-reminders';

const at = (time: string) => new Date(`2027-01-${time}:00Z`);

describe('battleReminderDue', () => {
  it('waits for the last run before the deadline', () => {
    const ends = at('08T21:30');
    const runs = ['08T01:20', '08T10:20', '08T14:20', '08T17:20', '08T20:20'];
    expect(runs.filter((run) => battleReminderDue(ends, 'Europe/London', at(run)))).toEqual([
      '08T20:20',
    ]);
  });

  it('comes the evening before when the time runs out at night', () => {
    // 4 AM in Tokyo: the 20:00 UTC and 17:00 UTC runs would wake the player.
    const ends = at('08T19:00');
    const runs = ['08T01:20', '08T10:20', '08T14:20', '08T17:20'];
    expect(runs.filter((run) => battleReminderDue(ends, 'Asia/Tokyo', at(run)))).toEqual([
      '08T14:20',
    ]);
  });

  it('does not count on a run that may start after the deadline', () => {
    // The 20:00 run can start as late as 20:59.
    expect(battleReminderDue(at('08T20:30'), 'Europe/London', at('08T17:20'))).toBe(true);
  });

  it('says nothing once the time is up, or when it is too late to play', () => {
    expect(battleReminderDue(at('08T17:00'), null, at('08T17:20'))).toBe(false);
    expect(battleReminderDue(at('08T17:22'), null, at('08T17:20'))).toBe(false);
  });
});

describe('battleReminderPush', () => {
  const battle = { id: 'b1', status: 'active', rival: 'Mira', expiresAt: at('08T21:30') };

  it('names the rival, the move and the time on the player’s clock', () => {
    expect(battleReminderPush([battle], 'Asia/Tokyo')).toMatchObject({
      title: 'Your move against Mira',
      body: 'Play before 6:30 AM on Saturday or the battle ends.',
      url: '/battle/b1',
    });
    expect(battleReminderPush([{ ...battle, status: 'pending' }], null)).toMatchObject({
      title: 'Mira is waiting for your answer',
      body: 'The challenge runs out at 9:30 PM UTC on Friday.',
    });
    expect(battleReminderPush([{ ...battle, status: 'deck_selection' }], null).body).toBe(
      'Choose your deck before 9:30 PM UTC on Friday.',
    );
  });

  it('makes one push of several battles', () => {
    expect(battleReminderPush([battle, { ...battle, id: 'b2' }], null)).toMatchObject({
      title: '2 battles are waiting for you',
      body: 'The first one runs out at 9:30 PM UTC on Friday.',
      url: '/battle',
    });
  });
});
