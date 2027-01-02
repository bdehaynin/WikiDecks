import { beforeEach, describe, expect, it, vi } from 'vitest';

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
  }),
}));
const db = vi.hoisted(() => ({
  friendship: { count: vi.fn(), create: vi.fn() },
  user: { findUnique: vi.fn() },
}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));
vi.mock('./friend-push', () => ({ pushFriendAccepted: vi.fn(async () => undefined) }));

import { friendInviteCode } from './friend-invite';
import { pushFriendAccepted } from './friend-push';
import { befriendInviterFromCookies } from './invited-friend';

const COOKIE = '__Secure-next-auth.callback-url';
const link = (code: string | null, from = '#from=direct') =>
  `https://wiki-decks.com/profile?userId=ada&invite=${code}${from}`;

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_SECRET', 'a-secret');
  vi.clearAllMocks();
  jar.clear();
  db.friendship.count.mockResolvedValue(0);
  db.user.findUnique.mockResolvedValue({
    isHouse: false,
    suspendedAt: null,
    suspendedUntil: null,
  });
});

describe('befriendInviterFromCookies', () => {
  it('makes a new Google account the friend of who sent the link', async () => {
    jar.set(COOKIE, link(friendInviteCode('ada')));
    await befriendInviterFromCookies('bo');
    expect(db.friendship.create).toHaveBeenCalledWith({
      data: { requesterId: 'ada', addresseeId: 'bo', status: 'ACCEPTED' },
    });
    expect(pushFriendAccepted).toHaveBeenCalledWith('bo', 'ada');
  });

  it('adds nobody for a plain page, a made-up code, a code of someone else or a link passed around', async () => {
    jar.set(COOKIE, 'https://wiki-decks.com/pack#from=direct');
    await befriendInviterFromCookies('bo');
    jar.set(COOKIE, link('zzz-0123456789abcdef'));
    await befriendInviterFromCookies('bo');
    jar.set(COOKIE, link(friendInviteCode('eve')));
    await befriendInviterFromCookies('bo');
    jar.set(COOKIE, link(friendInviteCode('ada')));
    db.friendship.count.mockResolvedValue(10);
    await befriendInviterFromCookies('bo');
    expect(db.friendship.create).not.toHaveBeenCalled();
  });

  it('never stops the sign-in', async () => {
    jar.set(COOKIE, link(friendInviteCode('ada')));
    db.friendship.create.mockRejectedValueOnce(new Error('connection lost'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    await expect(befriendInviterFromCookies('bo')).resolves.toBeUndefined();
  });
});
