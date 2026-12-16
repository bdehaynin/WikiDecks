import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  purchaseLock,
  purchaseLockForRequest,
  purchasesBlockedIn,
  requestCountry,
} from './purchases';

function req(country?: string) {
  return new Request('https://wiki-decks.com/api/stripe/checkout', {
    headers: country === undefined ? {} : { 'x-vercel-ip-country': country },
  });
}

afterEach(() => vi.unstubAllEnvs());

describe('country purchase block', () => {
  it('reads the Vercel geolocation header', () => {
    expect(requestCountry(req('jp'))).toBe('JP');
    expect(requestCountry(req('CA'))).toBe('CA');
    expect(requestCountry(req())).toBeNull();
    expect(requestCountry(req('not-a-country'))).toBeNull();
  });

  it('blocks Japan only', () => {
    expect(purchasesBlockedIn('JP')).toBe(true);
    expect(purchasesBlockedIn('jp')).toBe(true);
    for (const country of ['US', 'CA', 'GB', 'FR', 'DE', null, undefined]) {
      expect(purchasesBlockedIn(country)).toBe(false);
    }
  });

  it('keeps the global pause in charge while sales are closed', () => {
    vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'true');
    expect(purchaseLock(true)).toMatchObject({ code: 'PURCHASES_PAUSED', label: 'Coming soon' });
    expect(purchaseLockForRequest(req('US'))).toMatchObject({ code: 'PURCHASES_PAUSED' });
  });

  it('blocks visitors in Japan once sales reopen, and nobody else', () => {
    vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'false');
    expect(purchaseLockForRequest(req('JP'))).toEqual({
      code: 'PURCHASES_BLOCKED_IN_COUNTRY',
      label: 'Purchases are not available in your country',
      message: 'Purchases are not available in your country.',
    });
    expect(purchaseLockForRequest(req('US'))).toBeNull();
    expect(purchaseLockForRequest(req())).toBeNull();
  });
});
