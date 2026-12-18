import { describe, expect, it } from 'vitest';

import { isIndexable, PRODUCTION_ORIGIN, siteOrigin } from '@/lib/site';

describe('siteOrigin', () => {
  it('uses the explicit site URL first, without a trailing slash', () => {
    expect(
      siteOrigin({ NEXT_PUBLIC_SITE_URL: 'https://example.org/', VERCEL_ENV: 'production' }),
    ).toBe('https://example.org');
  });

  it('names the apex domain in production, not the deployment URL', () => {
    expect(siteOrigin({ VERCEL_ENV: 'production', VERCEL_URL: 'wiki-decks-abc.vercel.app' })).toBe(
      PRODUCTION_ORIGIN,
    );
  });

  it('names the deployment on a Preview', () => {
    expect(siteOrigin({ VERCEL_ENV: 'preview', VERCEL_URL: 'wiki-decks-abc.vercel.app' })).toBe(
      'https://wiki-decks-abc.vercel.app',
    );
  });

  it('falls back to NEXTAUTH_URL, then localhost', () => {
    expect(siteOrigin({ NEXTAUTH_URL: 'http://localhost:3001/' })).toBe('http://localhost:3001');
    expect(siteOrigin({})).toBe('http://localhost:3000');
  });
});

describe('isIndexable', () => {
  it('is true only in production', () => {
    expect(isIndexable({ VERCEL_ENV: 'production' })).toBe(true);
    expect(isIndexable({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(isIndexable({})).toBe(false);
  });
});
