/**
 * lib/turnstile.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for Turnstile token verification.
 *
 * Secret and fetch are injected, so every path - verified, rejected,
 * missing, transport failure, malformed payload, dev bypass - is pinned
 * without network or env access.
 */

import { describe, expect, it, vi } from 'vitest';

import { verifyTurnstileToken } from './turnstile';

const SECRET = 'test-secret';

function stubFetch(payload: unknown) {
  return vi.fn(async () => Response.json(payload));
}

function asFetch(mock: ReturnType<typeof stubFetch>): typeof fetch {
  return mock as unknown as typeof fetch;
}

describe('verifyTurnstileToken', () => {
  it('requires the expected action and exact hostname even after success', async () => {
    for (const metadata of [
      { action: 'signup', hostname: 'evil.example' },
      { action: 'pack_open', hostname: 'wiki-decks.com' },
      {},
    ]) {
      const fetchImpl = stubFetch({ success: true, ...metadata });
      expect(
        await verifyTurnstileToken('token', undefined, {
          secret: SECRET,
          expectedAction: 'signup',
          expectedHostnames: ['wiki-decks.com'],
          fetchImpl: asFetch(fetchImpl),
        }),
      ).toEqual({ ok: false, reason: 'failed' });
    }
    const fetchImpl = stubFetch({ success: true, action: 'signup', hostname: 'wiki-decks.com' });
    expect(
      await verifyTurnstileToken('token', undefined, {
        secret: SECRET,
        expectedAction: 'signup',
        expectedHostnames: ['wiki-decks.com'],
        fetchImpl: asFetch(fetchImpl),
      }),
    ).toEqual({ ok: true });
  });

  it('refuses dummy secrets in Production but supports isolated Preview testing', async () => {
    const fetchImpl = stubFetch({ success: true });
    vi.stubEnv('VERCEL_ENV', 'production');
    try {
      expect(
        await verifyTurnstileToken('dummy', undefined, {
          secret: '1x0000000000000000000000000000000AA',
          fetchImpl: asFetch(fetchImpl),
        }),
      ).toEqual({ ok: false, reason: 'error' });
      expect(fetchImpl).not.toHaveBeenCalled();
      vi.stubEnv('VERCEL_ENV', 'preview');
      expect(
        await verifyTurnstileToken('dummy', undefined, {
          secret: '1x0000000000000000000000000000000AA',
          expectedAction: 'signup',
          fetchImpl: asFetch(fetchImpl),
        }),
      ).toEqual({ ok: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('fails closed on HTTP failures and oversized tokens', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ success: true }, { status: 503 }),
    ) as typeof fetch;
    expect(await verifyTurnstileToken('token', undefined, { secret: SECRET, fetchImpl })).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(
      await verifyTurnstileToken('x'.repeat(2049), undefined, { secret: SECRET, fetchImpl }),
    ).toEqual({ ok: false, reason: 'missing' });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it('accepts a token Cloudflare confirms', async () => {
    const fetchImpl = stubFetch({ success: true });
    await expect(
      verifyTurnstileToken('token-123', '1.2.3.4', {
        secret: SECRET,
        fetchImpl: asFetch(fetchImpl),
      }),
    ).resolves.toEqual({
      ok: true,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [, init] = (fetchImpl.mock.calls[0] ?? []) as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(String(init.body)).toContain('response=token-123');
  });

  it('rejects a token Cloudflare refuses', async () => {
    const fetchImpl = stubFetch({ success: false, 'error-codes': ['invalid-input-response'] });
    await expect(
      verifyTurnstileToken('bad-token', undefined, {
        secret: SECRET,
        fetchImpl: asFetch(fetchImpl),
      }),
    ).resolves.toEqual({ ok: false, reason: 'failed' });
  });

  it('rejects missing tokens without calling Cloudflare', async () => {
    const fetchImpl = stubFetch({ success: true });
    for (const token of [null, undefined, '']) {
      await expect(
        verifyTurnstileToken(token, undefined, { secret: SECRET, fetchImpl: asFetch(fetchImpl) }),
      ).resolves.toEqual({ ok: false, reason: 'missing' });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fails closed on transport errors', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    await expect(
      verifyTurnstileToken('token-123', undefined, { secret: SECRET, fetchImpl }),
    ).resolves.toEqual({ ok: false, reason: 'error' });
  });

  it('fails closed on malformed payloads', async () => {
    for (const payload of [null, 42, 'ok', { success: 'yes' }, {}]) {
      const fetchImpl = stubFetch(payload);
      await expect(
        verifyTurnstileToken('token-123', undefined, {
          secret: SECRET,
          fetchImpl: asFetch(fetchImpl),
        }),
      ).resolves.toEqual({ ok: false, reason: 'failed' });
    }
  });

  it('bypasses with a warning when no secret is configured', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchImpl = stubFetch({ success: false });
    try {
      await expect(
        verifyTurnstileToken('anything', undefined, {
          secret: undefined,
          fetchImpl: asFetch(fetchImpl),
        }),
      ).resolves.toEqual({ ok: true });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]?.[0]).toMatch(/BYPASSED/);
    } finally {
      warn.mockRestore();
    }
  });

  it('fails closed without a secret in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetchImpl = stubFetch({ success: true });
    try {
      await expect(
        verifyTurnstileToken('anything', undefined, {
          secret: undefined,
          fetchImpl: asFetch(fetchImpl),
        }),
      ).resolves.toEqual({ ok: false, reason: 'error' });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledOnce();
    } finally {
      error.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
