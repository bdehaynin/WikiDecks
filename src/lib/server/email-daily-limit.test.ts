import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { count, sendEmail } = vi.hoisted(() => ({ count: vi.fn(), sendEmail: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { emailNotice: { count } } }));
vi.mock('@/lib/server/email', () => ({ sendEmail }));

import { NOTICE_EMAILS_PER_DAY, outbidEmail, sendNoticeEmail } from './email-notices';

const player = {
  id: 'cmplayer123',
  email: 'reader@example.com',
  username: 'reader',
  isBot: false,
  isHouse: false,
  lastSeenAt: null,
  emailOutbid: true,
  emailSold: true,
  emailStreak: false,
  emailFreePack: false,
};
const send = () =>
  sendNoticeEmail(player, 'OUTBID', outbidEmail({ cardTitle: 'Mount Fuji', amount: 120 }));

beforeEach(() => {
  sendEmail.mockReset().mockResolvedValue({ sent: true });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.unstubAllEnvs());

it('sends up to the daily limit, then keeps the rest for account emails', async () => {
  count.mockResolvedValue(NOTICE_EMAILS_PER_DAY);
  expect(await send()).toBe(true);
  count.mockResolvedValue(NOTICE_EMAILS_PER_DAY + 1);
  expect(await send()).toBe(false);
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

it('follows EMAIL_NOTICES_PER_DAY, and ignores an empty one', async () => {
  count.mockResolvedValue(500);
  vi.stubEnv('EMAIL_NOTICES_PER_DAY', '1000');
  expect(await send()).toBe(true);
  vi.stubEnv('EMAIL_NOTICES_PER_DAY', '');
  expect(await send()).toBe(false);
});
