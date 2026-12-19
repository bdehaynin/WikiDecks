import { describe, expect, it } from 'vitest';

import { parseProfileTab } from './profile-tabs';

describe('parseProfileTab', () => {
  it('keeps a known tab and falls back to the showcase', () => {
    expect(parseProfileTab('collection')).toBe('collection');
    expect(parseProfileTab('wishlist')).toBe('wishlist');
    expect(parseProfileTab('showcase')).toBe('showcase');
    expect(parseProfileTab('friends')).toBe('showcase');
    expect(parseProfileTab(null)).toBe('showcase');
    expect(parseProfileTab(undefined)).toBe('showcase');
  });
});
