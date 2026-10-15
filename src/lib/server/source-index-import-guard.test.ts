import { describe, expect, it } from 'vitest';
import {
  assertPreviewSourceIndexTarget,
  assertProductionSourceIndexTarget,
} from './source-index-import-guard';

const host = 'ep-preview.example.net';
const environment = {
  NEON_BRANCH: 'vercel-preview',
  DATABASE_URL_UNPOOLED: `postgresql://user:password@${host}/db`,
  DATABASE_URL: 'postgresql://user:password@ep-preview-pooler.example.net/db',
};
describe('Preview source-index write guard', () => {
  it('accepts the independently verified direct and pooled Preview endpoints', () => {
    expect(assertPreviewSourceIndexTarget(environment, host)).toBe(
      environment.DATABASE_URL_UNPOOLED,
    );
  });
  it('rejects Production, wrong branches, swapped endpoints and database mismatches', () => {
    for (const overrides of [
      { VERCEL_ENV: 'production' },
      { NEON_BRANCH: 'production' },
      { DATABASE_URL: 'postgresql://user:password@ep-production.example.net/db' },
      { DATABASE_URL_UNPOOLED: 'postgresql://user:password@ep-production.example.net/db' },
      { DATABASE_URL: 'postgresql://user:password@ep-preview-pooler.example.net/other' },
      { DATABASE_URL_UNPOOLED: '' },
    ]) {
      expect(() =>
        assertPreviewSourceIndexTarget({ ...environment, ...overrides }, host),
      ).toThrow();
    }
  });
});

describe('Production source-index write guard', () => {
  const production = {
    NEON_BRANCH: 'production',
    DATABASE_URL_UNPOOLED: 'postgresql://user:password@ep-production.example.net/db',
    DATABASE_URL: 'postgresql://user:password@ep-production-pooler.example.net/db',
  };

  it('accepts only the independently verified Production endpoint pair', () => {
    expect(assertProductionSourceIndexTarget(production, 'ep-production.example.net')).toBe(
      production.DATABASE_URL_UNPOOLED,
    );
  });

  it('rejects Preview, mismatched hosts, and Production invoked from Preview', () => {
    for (const overrides of [
      { NEON_BRANCH: 'vercel-preview' },
      { VERCEL_ENV: 'preview' },
      { DATABASE_URL: 'postgresql://user:password@ep-other-pooler.example.net/db' },
      { DATABASE_URL_UNPOOLED: 'postgresql://user:password@ep-other.example.net/db' },
    ]) {
      expect(() =>
        assertProductionSourceIndexTarget(
          { ...production, ...overrides },
          'ep-production.example.net',
        ),
      ).toThrow();
    }
  });
});
