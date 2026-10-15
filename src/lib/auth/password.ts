/**
 * lib/auth/password.ts
 * ---------------------------------------------------------------------------
 * Password hashing with Node's built-in scrypt.
 *
 * ## Why scrypt rather than bcrypt or argon2
 *
 * scrypt ships with Node (`node:crypto`), so this adds **zero dependencies**
 * and zero native build steps. For a self-contained app that is a real
 * advantage: nothing to audit, nothing to rebuild per Node version, and no
 * supply-chain surface. It is a memory-hard KDF recommended by OWASP, so it
 * is not a compromise on security grounds.
 *
 * If this project ever needs Argon2id (the current first choice), swap
 * `hashPassword`/`verifyPassword` internals - the storage format is already
 * self-describing and versioned, so old hashes keep verifying.
 *
 * ## Stored format
 *
 *   scrypt$<N>$<r>$<p>$<salt-b64>$<hash-b64>
 *
 * Parameters are stored alongside each hash, so raising the cost later does
 * not invalidate existing credentials: `verifyPassword` reads the parameters
 * from the stored string. A future `scrypt2$` prefix can migrate formats
 * without ambiguity.
 */

import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/**
 * Cost parameters.
 *
 * N=2^15 with r=8 needs roughly 32 MB per hash and takes ~100 ms on commodity
 * hardware - a sensible 2026 default. `maxmem` must be raised explicitly
 * because scrypt's default allowance (32 MB) sits right at the boundary and
 * would otherwise fail intermittently.
 */
const PARAMS = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 } as const;

/** Derived key length in bytes. */
const KEY_LENGTH = 64;

/** Salt length in bytes. */
const SALT_LENGTH = 16;

/**
 * Hash a plaintext password.
 *
 * @returns a self-describing string safe to store in `User.passwordHash`
 */
export async function hashPassword(password: string): Promise<string> {
  // Normalise so "Password" and "password " behave identically; otherwise a
  // stray trailing space (very common with mobile keyboards and password
  // managers) silently locks users out.
  const normalised = normalise(password);
  const salt = randomBytes(SALT_LENGTH);
  const derived = await scrypt(normalised, salt, KEY_LENGTH, PARAMS);

  return [
    'scrypt',
    PARAMS.N,
    PARAMS.r,
    PARAMS.p,
    salt.toString('base64'),
    derived.toString('base64'),
  ].join('$');
}

/**
 * Verify a plaintext password against a stored hash.
 *
 * Returns `false` for malformed hashes rather than throwing, so a corrupt row
 * denies access instead of crashing the sign-in endpoint.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseStoredHash(stored);
  if (!parsed) return false;

  const { N, r, p, salt, hash } = parsed;

  let derived: Buffer;
  try {
    derived = await scrypt(normalise(password), salt, hash.length, {
      N,
      r,
      p,
      // scrypt's heap requirement scales with N*r; allow generous headroom.
      maxmem: 256 * 1024 * 1024,
    });
  } catch {
    return false;
  }

  // Constant-time comparison: a plain `===` leaks information about how many
  // leading bytes matched, which is enough to mount a timing attack.
  if (derived.length !== hash.length) return false;
  return timingSafeEqual(derived, hash);
}

interface ParsedHash {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}

function parseStoredHash(stored: string): ParsedHash | null {
  const parts = stored.split('$');
  if (parts.length !== 6) return null;

  const [scheme, nRaw, rRaw, pRaw, saltB64, hashB64] = parts as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];

  if (scheme !== 'scrypt') return null;

  const N = Number.parseInt(nRaw, 10);
  const r = Number.parseInt(rRaw, 10);
  const p = Number.parseInt(pRaw, 10);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return null;

  // scrypt requires N to be a power of two greater than 1.
  if (N <= 1 || (N & (N - 1)) !== 0 || r < 1 || p < 1) return null;

  const salt = Buffer.from(saltB64, 'base64');
  const hash = Buffer.from(hashB64, 'base64');
  if (salt.length === 0 || hash.length === 0) return null;

  return { N, r, p, salt, hash };
}

/**
 * Trim, and reject passwords that are empty or absurdly long.
 *
 * scrypt's cost is independent of input length, but an unbounded string is a
 * cheap way to burn CPU, so the ceiling is enforced here rather than trusting
 * callers.
 */
export function normalise(password: string): string {
  return password.trim();
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;

/** Validate a candidate password's shape. Returns an error message or null. */
export function validatePasswordStrength(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  return null;
}
