// @vitest-environment jsdom
/**
 * components/auth-form.test.tsx
 * ---------------------------------------------------------------------------
 * Unit tests for the post-auth redirect guard: only absolute app paths are
 * honoured, everything else falls back to the pack stage.
 */

import { describe, expect, it } from 'vitest';

import { safeCallbackUrl } from './auth-form';

describe('safeCallbackUrl', () => {
  it('honours absolute app paths', () => {
    expect(safeCallbackUrl('/pack')).toBe('/pack');
    expect(safeCallbackUrl('/collection/sets')).toBe('/collection/sets');
    expect(safeCallbackUrl('/trades?tab=incoming')).toBe('/trades?tab=incoming');
  });

  it('falls back for blank, remote and protocol-relative targets', () => {
    expect(safeCallbackUrl(null)).toBe('/pack');
    expect(safeCallbackUrl(undefined)).toBe('/pack');
    expect(safeCallbackUrl('')).toBe('/pack');
    expect(safeCallbackUrl('https://evil.example/phish')).toBe('/pack');
    expect(safeCallbackUrl('http://evil.example/')).toBe('/pack');
    expect(safeCallbackUrl('/\\evil.example')).toBe('/pack');
    expect(safeCallbackUrl('/\\/evil.example')).toBe('/pack');
    expect(safeCallbackUrl('/\tevil')).toBe('/pack');
    expect(safeCallbackUrl('//evil.example/')).toBe('/pack');
    expect(safeCallbackUrl('javascript:alert(1)')).toBe('/pack');
  });
});
