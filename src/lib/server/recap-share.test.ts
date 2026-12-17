// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recapShareCode, verifyRecapShareCode } from './recap-share';

const USER = 'clx0abc123def456ghi789jk';

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('recap share codes', () => {
  it('round-trips the player and year', () => {
    const code = recapShareCode(USER, 2026)!;
    expect(code).toMatch(new RegExp(`^${USER}-2026-[a-f0-9]{16}$`));
    expect(verifyRecapShareCode(code)).toEqual({ userId: USER, year: 2026 });
  });

  it('rejects a code edited to point at another player or year', () => {
    const code = recapShareCode(USER, 2026)!;
    const signature = code.split('-')[2];
    expect(verifyRecapShareCode(`clx0zzz123def456ghi789jk-2026-${signature}`)).toBeNull();
    expect(verifyRecapShareCode(`${USER}-2025-${signature}`)).toBeNull();
  });

  it('rejects malformed codes and codes from another secret', () => {
    const code = recapShareCode(USER, 2026)!;
    expect(verifyRecapShareCode(undefined)).toBeNull();
    expect(verifyRecapShareCode('nope')).toBeNull();
    expect(verifyRecapShareCode(`${code}0`)).toBeNull();
    vi.stubEnv('NEXTAUTH_SECRET', 'rotated');
    expect(verifyRecapShareCode(code)).toBeNull();
  });

  it('makes no code without a server secret', () => {
    vi.stubEnv('NEXTAUTH_SECRET', '');
    expect(recapShareCode(USER, 2026)).toBeNull();
    expect(verifyRecapShareCode(`${USER}-2026-0123456789abcdef`)).toBeNull();
  });
});
