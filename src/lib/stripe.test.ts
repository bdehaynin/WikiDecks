import { afterEach, describe, expect, it, vi } from 'vitest';
import { getStripe } from './stripe';
afterEach(() => vi.unstubAllEnvs());
describe('Stripe deployment mode', () => {
  it('refuses a live secret or restricted key in Preview before client creation', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    for (const key of ['sk_live_placeholder', 'rk_live_placeholder', 'invalid']) {
      vi.stubEnv('STRIPE_SECRET_KEY', key);
      expect(() => getStripe()).toThrow('Preview requires a Stripe test-mode key');
    }
  });
  it('refuses a test key in Production', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_placeholder');
    expect(() => getStripe()).toThrow('Production requires a Stripe live-mode key');
  });
});
