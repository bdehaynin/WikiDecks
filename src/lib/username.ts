/**
 * lib/username.ts
 * ---------------------------------------------------------------------------
 * Display-name changes (settings page, OAuth and credentials users alike).
 *
 * Stricter than account creation on purpose: creation derives names from
 * emails and allows 24 chars, while a *chosen* name is capped at 20 so
 * profile tiles, duel banners and mentions never overflow. Uniqueness is
 * checked against the database in the route - this file only validates
 * shape, so it stays pure and unit-testable.
 */

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;

/** Letters, digits, `_` and `-` (same alphabet as OAuth derivation). */
export const USERNAME_PATTERN = /^[a-zA-Z0-9_-]+$/;

export type UsernameError = 'EMPTY' | 'BAD_LENGTH' | 'BAD_CHARS';

/**
 * Clean a candidate display name: trimmed, 3-20 chars, alphanumeric plus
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
