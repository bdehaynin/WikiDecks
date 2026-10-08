/**
 * lib/brand.test.ts
 * ---------------------------------------------------------------------------
 * Brand assertions: the product name is WikiDecks everywhere it matters, and
 * the old name survives nowhere in the brand module.
 */

import { describe, expect, it } from 'vitest';

import { APP_NAME, APP_SHORT_TAGLINE, APP_TAGLINE, PRO_NAME } from './brand';
import * as brand from './brand';

describe('WikiDecks brand', () => {
  it('names the app WikiDecks', () => {
    expect(APP_NAME).toBe('WikiDecks');
    expect(PRO_NAME).toBe('WikiDecks PRO');
  });

  it('keeps taglines non-empty', () => {
    expect(APP_TAGLINE.length).toBeGreaterThan(20);
    expect(APP_SHORT_TAGLINE.length).toBeGreaterThan(20);
  });

  it('exposes no language subtitle: English is the default, not a label', () => {
    expect(Object.keys(brand).sort()).toEqual([
      'APP_NAME',
      'APP_SHORT_TAGLINE',
      'APP_TAGLINE',
      'PRO_NAME',
    ]);
  });

  it('contains no trace of the old name', () => {
    for (const value of [APP_NAME, PRO_NAME, APP_TAGLINE, APP_SHORT_TAGLINE]) {
      expect(value).not.toMatch(/wikimasters/i);
      expect(value).not.toMatch(/wiki-masters/i);
    }
  });
});
