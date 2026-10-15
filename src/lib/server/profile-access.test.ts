import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ user: vi.fn(), friend: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: m.user }, friendship: { findFirst: m.friend } },
}));
import { canViewProfile } from './profile-access';
beforeEach(() => {
  vi.resetAllMocks();
  m.user.mockResolvedValue({ profilePublic: false });
  m.friend.mockResolvedValue(null);
});
it('allows the owner and accepted friends but denies guests and strangers', async () => {
  expect(await canViewProfile('owner', 'owner')).toBe(true);
  expect(await canViewProfile('owner', null)).toBe(false);
  expect(await canViewProfile('owner', 'stranger')).toBe(false);
  m.friend.mockResolvedValue({ id: 'accepted' });
  expect(await canViewProfile('owner', 'friend')).toBe(true);
  expect(m.friend).toHaveBeenLastCalledWith(
    expect.objectContaining({ where: expect.objectContaining({ status: 'ACCEPTED' }) }),
  );
});
it('allows public viewing and denies missing accounts', async () => {
  m.user.mockResolvedValue({ profilePublic: true });
  expect(await canViewProfile('owner', null)).toBe(true);
  m.user.mockResolvedValue(null);
  expect(await canViewProfile('missing', 'missing')).toBe(false);
});
