/**
 * lib/register-input.ts
 * ---------------------------------------------------------------------------
 * What a sign-up must look like, shared by the form and the server, so a typo
 * is caught before the single-use security check is spent on it.
 */

import { usernameBlocked } from '@/lib/username';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;

/** Username rules: 3-24 chars, letters/digits/underscore/hyphen. */
const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,24}$/;

/**
 * Deliberately permissive: enough to catch obvious typos without rejecting
 * valid addresses. Full RFC 5322 validation rejects real addresses.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** What is wrong with an address, or null. */
export function emailError(email: string): string | null {
  return EMAIL_PATTERN.test(email.trim()) ? null : 'That does not look like a valid email address.';
}

export type RegisterField = 'email' | 'username' | 'password';

/** Validate a candidate password's shape. Returns an error message or null. */
export function validatePasswordStrength(password: string): string | null {
  // Spaces around it are dropped before it is saved, so they do not count.
  if (password.trim().length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  return null;
}

/** One message per field that is wrong; empty when the sign-up can be sent. */
export function registerErrors(
  input: { email: string; username: string; password: string },
  blockedWords = '',
): Partial<Record<RegisterField, string>> {
  const errors: Partial<Record<RegisterField, string>> = {};
  const username = input.username.trim();
  const badEmail = emailError(input.email);
  if (badEmail) errors.email = badEmail;
  if (!USERNAME_PATTERN.test(username)) {
    errors.username =
      'Username must be 3-24 characters, using only letters, numbers, underscores or hyphens.';
  } else if (usernameBlocked(username, blockedWords)) {
    errors.username = 'This username contains a word that is not allowed.';
  }
  const weak = validatePasswordStrength(input.password);
  if (weak) errors.password = weak;
  return errors;
}
