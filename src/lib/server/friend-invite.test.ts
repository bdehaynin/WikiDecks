// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { FRIEND_INVITE_DAYS, friendInviteCode, isFriendInvite } from './friend-invite';

const ADA = 'clx0abc123def456ghi789jk';
const NOW = Date.UTC(2027, 0, 2, 12);
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it('opens for the player who sent it, and nobody else', () => {
  const code = friendInviteCode(ADA, NOW)!;
  expect(isFriendInvite(code, ADA, NOW)).toBe(true);
  expect(isFriendInvite(code, 'clx0zzz123def456ghi789jk', NOW)).toBe(false);
});

it('works for two weeks, and its last day cannot be moved', () => {
  const code = friendInviteCode(ADA, NOW)!;
  expect(isFriendInvite(code, ADA, NOW + FRIEND_INVITE_DAYS * DAY)).toBe(true);
  expect(isFriendInvite(code, ADA, NOW + (FRIEND_INVITE_DAYS + 1) * DAY)).toBe(false);
  const later = friendInviteCode(ADA, NOW + 30 * DAY)!.split('-')[0];
  expect(isFriendInvite(`${later}-${code.split('-')[1]}`, ADA, NOW)).toBe(false);
});

it('refuses anything that is not a code', () => {
  for (const code of [undefined, null, 7, '', 'nope', `${friendInviteCode(ADA, NOW)}0`]) {
    expect(isFriendInvite(code, ADA, NOW)).toBe(false);
  }
});

it('hands out and accepts nothing without a server secret', () => {
  const code = friendInviteCode(ADA, NOW);
  vi.stubEnv('NEXTAUTH_SECRET', '');
  expect(friendInviteCode(ADA, NOW)).toBeNull();
  expect(isFriendInvite(code, ADA, NOW)).toBe(false);
});
