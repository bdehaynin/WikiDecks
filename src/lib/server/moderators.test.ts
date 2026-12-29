import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));

import { isModerator } from './moderators';

afterEach(() => vi.unstubAllEnvs());

describe('isModerator', () => {
  const confirmed = new Date();
  it('takes the listed addresses, confirmed ones only', () => {
    vi.stubEnv('MODERATOR_EMAILS', ' Owner@example.com , second@example.com');
    expect(isModerator({ email: 'owner@example.com', emailVerifiedAt: confirmed })).toBe(true);
    expect(isModerator({ email: 'owner@example.com', emailVerifiedAt: null })).toBe(false);
    expect(isModerator({ email: 'player@example.com', emailVerifiedAt: confirmed })).toBe(false);
  });
  it('is nobody when the list is empty', () => {
    vi.stubEnv('MODERATOR_EMAILS', '');
    expect(isModerator({ email: '', emailVerifiedAt: confirmed })).toBe(false);
  });
});
