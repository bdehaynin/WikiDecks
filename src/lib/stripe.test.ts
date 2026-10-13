import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAppUrl, getStripe } from './stripe';
const mocks = vi.hoisted(() => ({ construct: vi.fn() }));
vi.mock('stripe', () => ({
  default: class {
    constructor(key: string) {
      mocks.construct(key);
    }
  },
}));
afterEach(() => vi.unstubAllEnvs());
describe('Stripe deployment mode', () => {
  it('uses the owner-provided test-key name only in Preview', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('STRIPE_SECRET_KEY_TEST', 'sk_test_preview_placeholder');
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_production_placeholder');
    getStripe();
    expect(mocks.construct).toHaveBeenLastCalledWith('sk_test_preview_placeholder');
    vi.stubEnv('VERCEL_ENV', 'production');
    getStripe();
    expect(mocks.construct).toHaveBeenLastCalledWith('sk_live_production_placeholder');
  });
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

describe('payment return origin', () => {
  it('uses the stable Preview branch origin instead of a shared production auth URL', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('VERCEL_BRANCH_URL', 'audit-branch.vercel.app');
    vi.stubEnv('VERCEL_URL', 'audit-deployment.vercel.app');
    vi.stubEnv('NEXTAUTH_URL', 'https://wiki-decks.com');
    expect(getAppUrl()).toBe('https://audit-branch.vercel.app');
  });
  it('keeps Production on its configured canonical origin', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('VERCEL_BRANCH_URL', 'main.vercel.app');
    vi.stubEnv('NEXTAUTH_URL', 'https://wiki-decks.com/');
    expect(getAppUrl()).toBe('https://wiki-decks.com');
  });
  it('returns to the exact assigned Preview host used by the customer, rejecting other hosts', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('VERCEL_BRANCH_URL', 'audit-branch.vercel.app');
    vi.stubEnv('VERCEL_URL', 'audit-deployment.vercel.app');
    expect(getAppUrl('https://audit-deployment.vercel.app/api/stripe/checkout')).toBe(
      'https://audit-deployment.vercel.app',
    );
    expect(getAppUrl('https://attacker.example/')).toBe('https://audit-branch.vercel.app');
    expect(getAppUrl('http://audit-deployment.vercel.app/')).toBe(
      'https://audit-branch.vercel.app',
    );
  });
});
