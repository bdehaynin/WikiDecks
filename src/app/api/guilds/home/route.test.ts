import { beforeEach, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { pushGuildInvite, pushGuildLead } from '@/lib/server/friend-push';
import { GuildActionError, manageGuild } from '@/lib/server/guild-hub';
import { inviteAlertLimiter } from '@/lib/server/shared-rate-limit';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/friend-push', () => ({ pushGuildInvite: vi.fn(), pushGuildLead: vi.fn() }));
vi.mock('@/lib/server/shared-rate-limit', () => ({ inviteAlertLimiter: { attempt: vi.fn() } }));
vi.mock('@/lib/server/guild-hub', () => ({
  guildHub: vi.fn(),
  manageGuild: vi.fn(),
  GuildActionError: class extends Error {
    constructor(
      message: string,
      readonly status = 400,
    ) {
      super(message);
    }
  },
}));

const manage = vi.mocked(manageGuild);
const post = (body: unknown) =>
  POST(
    new Request('http://localhost/api/guilds/home', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('anna');
  manage.mockResolvedValue({ ok: true });
  vi.mocked(inviteAlertLimiter.attempt).mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
});

it('refuses visitors and anything that is not an object', async () => {
  expect((await post([])).status).toBe(400);
  vi.mocked(getCurrentUserId).mockResolvedValue(null);
  expect((await post({ action: 'invite', userId: 'ben' })).status).toBe(401);
  expect(manage).not.toHaveBeenCalled();
});

it('tells an invited friend, once an hour at most', async () => {
  await post({ action: 'invite', userId: 'ben' });
  expect(pushGuildInvite).toHaveBeenCalledExactlyOnceWith('anna', 'ben');
  vi.mocked(inviteAlertLimiter.attempt).mockResolvedValue({ allowed: false, retryAfterSeconds: 1 });
  expect((await post({ action: 'invite', userId: 'ben' })).status).toBe(200);
  expect(pushGuildInvite).toHaveBeenCalledOnce();
});

it('tells the new leader, and nobody about the other actions', async () => {
  await post({ action: 'transfer', userId: 'ben' });
  expect(pushGuildLead).toHaveBeenCalledExactlyOnceWith('anna', 'ben');
  await post({ action: 'kick', userId: 'ben' });
  await post({ action: 'clear-wishlist' });
  expect(pushGuildLead).toHaveBeenCalledOnce();
  expect(pushGuildInvite).not.toHaveBeenCalled();
});

it('passes on why an action is refused, and sends nothing', async () => {
  manage.mockRejectedValue(new GuildActionError('Only the guild leader can do that.', 403));
  const refused = await post({ action: 'transfer', userId: 'ben' });
  expect(refused.status).toBe(403);
  expect(await refused.json()).toEqual({ error: 'Only the guild leader can do that.' });
  manage.mockRejectedValue({ code: 'P2002' });
  expect((await post({ action: 'edit', name: 'Night Owls' })).status).toBe(409);
  manage.mockRejectedValue(new Error('down'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await post({ action: 'edit', name: 'Night Owls' })).status).toBe(500);
  expect(pushGuildLead).not.toHaveBeenCalled();
});
