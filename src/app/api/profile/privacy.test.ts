import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  access: vi.fn(),
  profile: vi.fn(),
  inventory: vi.fn(),
  wishlist: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/social', () => ({ contactAllowed: vi.fn(async () => true) }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn(async () => 'viewer') }));
vi.mock('@/lib/server/profile-access', () => ({ canViewProfile: m.access }));
vi.mock('@/lib/server/profile', () => ({ getPlayerProfile: m.profile }));
vi.mock('@/lib/server/trades', () => ({ getPublicInventory: m.inventory }));
vi.mock('@/lib/server/wishlist', () => ({ listWishlist: m.wishlist }));
import { GET as profile } from '../users/profile/route';
import { GET as inventory } from '../users/inventory/route';
import { GET as wishlist } from '../wishlist/route';
beforeEach(() => {
  vi.resetAllMocks();
  m.access.mockResolvedValue(false);
});
it('blocks all three private-profile entry points before fetching any collection or showcase data', async () => {
  const request = new Request('http://localhost/api/unused?userId=owner');
  for (const handler of [profile, inventory, wishlist])
    expect((await handler(request)).status).toBe(403);
  expect(m.profile).not.toHaveBeenCalled();
  expect(m.inventory).not.toHaveBeenCalled();
  expect(m.wishlist).not.toHaveBeenCalled();
  expect(m.access).toHaveBeenCalledWith('owner', 'viewer');
});
