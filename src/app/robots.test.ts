import { afterEach, describe, expect, it, vi } from 'vitest';

import robots from './robots';

afterEach(() => vi.unstubAllEnvs());

describe('robots.txt', () => {
  it('turns marketing robots away and keeps search engines welcome', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    const [everyone, marketing] = [robots().rules].flat();

    expect(everyone).toMatchObject({ userAgent: '*', disallow: ['/api/'] });
    expect(everyone?.allow).toContain('/');
    expect(marketing).toMatchObject({ disallow: '/' });
    expect(marketing?.userAgent).toContain('SemrushBot');
    expect(marketing?.userAgent).not.toContain('Googlebot');
  });

  it('keeps every robot out of a Preview', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(robots().rules).toEqual({ userAgent: '*', disallow: '/' });
  });
});
