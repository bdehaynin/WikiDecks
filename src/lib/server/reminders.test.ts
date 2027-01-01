import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findMany: vi.fn() },
  webPushSubscription: { findMany: vi.fn() },
  emailNotice: { findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
}));
const sendWebPush = vi.hoisted(() => vi.fn());

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));
vi.mock('./web-push', () => ({ PUSH_KEEP_SECONDS: 60, pushPublicKey: () => 'key', sendWebPush }));

import { sendFreePackReminders } from './reminders';

const HOUR = 3_600_000;
/** 8 PM on January 5 in New York: the run that reminds the Americas. */
const NOW = new Date('2027-01-06T01:00:00Z');

const away = {
  id: 'ada',
  email: 'ada@wiki.org',
  username: 'ada',
  isBot: false,
  isHouse: false,
  lastSeenAt: new Date(NOW.getTime() - 26 * HOUR),
  emailOutbid: false,
  emailSold: false,
  emailStreak: false,
  emailFreePack: false,
  freeBoosters: 5,
  lastPackRefillAt: new Date(NOW.getTime() - 26 * HOUR),
  subscriptionTier: 'FREE',
  subscriptionExpiresAt: null,
  timeZone: 'America/New_York',
};

/** Ada's last streak reminder, given to whoever asks for one it matches. */
function lastStreakReminder(at: Date) {
  const refId = at.toISOString().slice(0, 10);
  db.emailNotice.findMany.mockImplementation(
    async ({ where }: { where: { refId?: string; createdAt?: { gt: Date } } }) =>
      (where.refId ?? refId) === refId && at > (where.createdAt?.gt ?? new Date(0))
        ? [{ userId: 'ada' }]
        : [],
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findMany.mockResolvedValue([away]);
  db.webPushSubscription.findMany.mockResolvedValue([{ userId: 'ada' }]);
  sendWebPush.mockResolvedValue(1);
});

describe('free-pack reminders', () => {
  it('wait for the next day after a streak reminder, also past midnight UTC', async () => {
    lastStreakReminder(new Date('2027-01-05T20:00:00Z'));
    expect(await sendFreePackReminders(NOW)).toBe(0);
    expect(sendWebPush).not.toHaveBeenCalled();
  });

  it('go out when the last streak reminder was the day before', async () => {
    lastStreakReminder(new Date('2027-01-04T20:00:00Z'));
    expect(await sendFreePackReminders(NOW)).toBe(1);
  });
});
