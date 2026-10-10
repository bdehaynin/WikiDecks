/**
 * lib/seed-titles.test.ts
 * ---------------------------------------------------------------------------
 * Contract for the seeded catalogue: at least 200 articles, no duplicates,
 * clean titles, and the marquee topics from every domain present.
 *
 * Resolution against live Wikipedia happens in the seed itself (renamed
 * articles log as unavailable and skip); what this pins is that the list
 * cannot silently shrink below the 200-card catalogue or seed the same
 * article twice.
 */

import { describe, expect, it } from 'vitest';

import { SEED_TITLES, seedTitleCount } from './seed-titles';

/** Marquee topics, one per domain - the catalogue's recognisability floor. */
const MARQUEE_TITLES = [
  'Marie Curie',
  'Napoleon',
  'Cleopatra',
  'Julius Caesar',
  'DNA',
  'Black hole',
  'General relativity',
  'Mars',
  'Mona Lisa',
  'Rage Against the Machine',
  'Ludwig van Beethoven',
  'The Great Wave off Kanagawa',
  'Pantheon, Rome',
  'Kiribati',
  'Mount Everest',
  'Amazon River',
  'Video game',
  'Internet',
  'Film',
] as const;

describe('SEED_TITLES', () => {
  it('holds at least 200 articles', () => {
    expect(SEED_TITLES.length).toBeGreaterThanOrEqual(200);
    expect(seedTitleCount()).toBeGreaterThanOrEqual(200);
  });

  it('contains no duplicates (case-insensitive)', () => {
    const lowered = SEED_TITLES.map((title) => title.toLowerCase());
    expect(new Set(lowered).size).toBe(SEED_TITLES.length);
  });

  it('ships clean titles (no padding, no empties)', () => {
    for (const title of SEED_TITLES) {
      expect(title.length).toBeGreaterThan(0);
      expect(title.trim()).toBe(title);
    }
  });

  it('covers the marquee topics of every domain', () => {
    for (const title of MARQUEE_TITLES) {
      expect(SEED_TITLES).toContain(title);
    }
  });
});
