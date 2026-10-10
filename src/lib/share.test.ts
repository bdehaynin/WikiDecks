/**
 * lib/share.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for profile sharing: URL construction (id-based, trimmed,
 * encoded) and clipboard copying with its fallback chain.
 */

import { describe, expect, it, vi } from 'vitest';

import { buildProfileShareUrl, copyTextToClipboard } from './share';

describe('buildProfileShareUrl', () => {
  it('builds the id-addressed public profile link', () => {
    expect(buildProfileShareUrl('https://wikidecks.com', 'u-1')).toBe(
      'https://wikidecks.com/profile?userId=u-1',
    );
  });

  it('trims and de-slashes the origin, encodes the id', () => {
    expect(buildProfileShareUrl('https://wikidecks.com///', 'u 1')).toBe(
      'https://wikidecks.com/profile?userId=u%201',
    );
  });

  it('returns null for unusable inputs', () => {
    expect(buildProfileShareUrl('', 'u-1')).toBeNull();
    expect(buildProfileShareUrl('https://wikidecks.com', '   ')).toBeNull();
  });
});

describe('copyTextToClipboard', () => {
  it('prefers the async clipboard API', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await expect(copyTextToClipboard('hello')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
    vi.unstubAllGlobals();
  });

  it('reports failure instead of throwing when nothing works', async () => {
    vi.stubGlobal('navigator', {});
    await expect(copyTextToClipboard('hello')).resolves.toBe(false);
    vi.unstubAllGlobals();
  });
});
