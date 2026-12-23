/**
 * lib/username.ts
 * ---------------------------------------------------------------------------
 * Display-name changes (settings page, OAuth and credentials users alike).
 *
 * Chosen names allow 3–24 characters, matching the reference settings flow.
 * Account creation can still derive a default name. Uniqueness is
 * checked against the database in the route - this file only validates
 * shape, so it stays pure and unit-testable.
 */

import { hasOffensiveWord } from '@/lib/offensive-words';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 24;
export const USERNAME_CHANGE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export function nextUsernameChangeAt(changedAt: Date | string | null | undefined): Date | null {
  if (!changedAt) return null;
  const time = new Date(changedAt).getTime();
  return Number.isFinite(time) ? new Date(time + USERNAME_CHANGE_COOLDOWN_MS) : null;
}

/**
 * Names ending in "PNJ" (French for NPC, however it is spelt or punctuated)
 * stay off limits to players: bots first carried that ending, so a player
 * with it would pass for one. Bots themselves now have plain names.
 */
export const BOT_NAME_LABEL = 'PNJ';

export function hasBotLabel(username: string): boolean {
  return username.toLowerCase().replace(/[_-]/g, '').endsWith(BOT_NAME_LABEL.toLowerCase());
}

/**
 * Words no player name may contain, however they are written, so nobody can
 * pass for the game itself or its game-run accounts ("WikiDecks_Team",
 * "RunByTheGame"). Guild names follow the same rule (`guildNameReserved`).
 */
const RESERVED_USERNAME_PARTS = ['wikidecks', 'runbythegame'];

export function usernameBlocked(username: string, extra = ''): boolean {
  if (hasBotLabel(username) || hasOffensiveWord(username)) return true;
  const normalized = username.toLowerCase().replace(/[_-]/g, '');
  if (RESERVED_USERNAME_PARTS.some((part) => normalized.includes(part))) return true;
  // Reserve identities that impersonate account/security staff; deployments can add terms.
  return [
    'admin',
    'administrator',
    'moderator',
    'support',
    ...extra
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  ].some((word) => normalized === word);
}

/** Letters, digits, `_` and `-` (same alphabet as OAuth derivation). */
export const USERNAME_PATTERN = /^[a-zA-Z0-9_-]+$/;

export type UsernameError = 'EMPTY' | 'BAD_LENGTH' | 'BAD_CHARS';

/**
 * Clean a candidate display name: trimmed, 3-24 chars, alphanumeric plus
 * `_`/`-`. Returns the stored form on success.
 */
export function parseUsername(
  value: unknown,
): { ok: true; username: string } | { ok: false; reason: UsernameError } {
  if (typeof value !== 'string') return { ok: false, reason: 'EMPTY' };
  const username = value.trim();
  if (username.length === 0) return { ok: false, reason: 'EMPTY' };
  if (username.length < USERNAME_MIN_LENGTH || username.length > USERNAME_MAX_LENGTH) {
    return { ok: false, reason: 'BAD_LENGTH' };
  }
  if (!USERNAME_PATTERN.test(username)) return { ok: false, reason: 'BAD_CHARS' };
  return { ok: true, username };
}

/**
 * Prisma filter for "this exact name, whatever its letter case". Prisma runs
 * a case-insensitive `equals` as ILIKE, where `_` stands for any letter:
 * unescaped, looking up "al_ce" finds "alice".
 */
export function sameUsername(username: string) {
  return { equals: username.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
}
