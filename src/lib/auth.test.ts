/**
 * lib/auth.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for OAuth username derivation: profile names become valid,
 * register-compatible usernames, with deterministic fallbacks when the name
 * is missing or unusable.
 */

import { describe, expect, it, vi } from 'vitest';

import { BOOSTER_CAP } from './boosters';
import { ensureOAuthUser, sanitizeOAuthUsername } from './auth';

vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: vi.fn(), create: vi.fn() } },
}));

import { prisma } from '@/lib/prisma';

const mockedFind = vi.mocked(prisma.user.findUnique);
const mockedCreate = vi.mocked(prisma.user.create);

describe('sanitizeOAuthUsername', () => {
  it('keeps clean names, trimming spaces', () => {
    expect(sanitizeOAuthUsername('Ada Lovelace', 'ada@example.com')).toBe('AdaLovelace');
    expect(sanitizeOAuthUsername('  taylor-swift_13  ', 't@example.com')).toBe('taylor-swift_13');
  });

  it('falls back to the email local part when the name is missing', () => {
    expect(sanitizeOAuthUsername(null, 'grace.hopper@example.com')).toBe('gracehopper');
    expect(sanitizeOAuthUsername('', 'alan@turing.test')).toBe('alan');
  });

  it('falls back to trainer when nothing usable remains', () => {
    expect(sanitizeOAuthUsername('!!!', '!!!@example.com')).toBe('trainer');
    expect(sanitizeOAuthUsername(null, 'ab@example.com')).toBe('trainer');
  });

  it('truncates to the 24-character register limit', () => {
    expect(
      sanitizeOAuthUsername('averylongdisplaynamethatkeepsgoing', 'x@example.com').length,
    ).toBeLessThanOrEqual(24);
  });
});

describe('ensureOAuthUser signup grant', () => {
  it('stocks fresh OAuth accounts with a full 10-pack pile', async () => {
    mockedFind.mockResolvedValue(null);
    mockedCreate.mockResolvedValue({
      id: 'u-1',
      username: 'Ada',
      email: 'a@x',
      avatar: null,
    } as never);
    await ensureOAuthUser({ email: 'a@x', name: 'Ada' });
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ coins: 1000, freeBoosters: BOOSTER_CAP }),
      }),
    );
    expect(BOOSTER_CAP).toBe(10);
  });
});
