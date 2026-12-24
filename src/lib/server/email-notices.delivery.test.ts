import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  findUnique: vi.fn(),
  notice: { count: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock('@/lib/server/email', () => ({ sendEmail: mocks.sendEmail }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: mocks.findUnique }, emailNotice: mocks.notice },
}));

import {
  emailAuctionNotice,
  NOTICE_EMAILS_PER_DAY,
  type NoticeRecipient,
  sendNoticeEmail,
  soldEmail,
} from './email-notices';

const player: NoticeRecipient = {
  id: 'p',
  email: 'reader@site.com',
  username: 'reader',
  isBot: false,
  isHouse: false,
  lastSeenAt: null,
  emailOutbid: true,
  emailSold: true,
  emailStreak: true,
  emailFreePack: true,
};
const content = soldEmail({ price: 10, buyerName: 'Lumen', cardTitle: 'Mount Fuji' });

/** Today's notices: `reminders` of them reminders, `all` in total. */
function sentToday(all: number, reminders: number) {
  mocks.notice.count.mockImplementation(async ({ where }: { where: { OR?: unknown[] } }) =>
    where.OR === undefined ? 0 : where.OR.length === 3 ? all : reminders,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.findUnique.mockResolvedValue(player);
  sentToday(1, 0);
});
afterEach(() => vi.useRealTimers());

async function sellNotice() {
  const done = emailAuctionNotice('p', 'SOLD', 'a', content);
  await vi.runAllTimersAsync();
  await done;
}

describe('auction emails', () => {
  it('tries once more when the mail service fails', async () => {
    mocks.sendEmail.mockResolvedValueOnce({ sent: false }).mockResolvedValueOnce({ sent: true });
    await sellNotice();
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(mocks.notice.deleteMany).not.toHaveBeenCalled();
  });

  it('stops after the second failure and frees the notice', async () => {
    mocks.sendEmail.mockResolvedValue({ sent: false });
    await sellNotice();
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(mocks.notice.deleteMany).toHaveBeenCalledOnce();
  });
});

describe('the daily ceiling', () => {
  it('keeps room for auction emails when many reminders go out', async () => {
    mocks.sendEmail.mockResolvedValue({ sent: true });
    sentToday(41, 41);
    expect(await sendNoticeEmail(player, 'STREAK', content)).toBe(false);
    expect(await sendNoticeEmail(player, 'SOLD', content)).toBe(true);
    sentToday(40, 40);
    expect(await sendNoticeEmail(player, 'FREE_PACK', content)).toBe(true);
  });

  it('stops every kind at the ceiling', async () => {
    sentToday(NOTICE_EMAILS_PER_DAY + 1, 0);
    expect(await sendNoticeEmail(player, 'SOLD', content)).toBe(false);
    expect(await sendNoticeEmail(player, 'STREAK', content)).toBe(false);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
});
