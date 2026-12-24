/**
 * lib/categories/popular.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for single-category assignment.
 *
 * Maintenance filtering, popularity aggregation and the primary-category
 * pick (including ties) are pinned here; the seed and the sets builder
 * share this module so stored values and live math cannot disagree.
 */

import { describe, expect, it } from 'vitest';

import {
  categoryPopularity,
  isCollectionSetCategory,
  isMaintenanceCategory,
  isTopicalCategory,
  primaryCategoryFor,
} from './popular';
import { CURATED_COLLECTION_SET_TITLES } from './curated-sets';

describe('isTopicalCategory', () => {
  it('keeps subject categories', () => {
    expect(isTopicalCategory('State parks of Michigan')).toBe(true);
    expect(isTopicalCategory('Battleships of the Imperial German Navy')).toBe(true);
  });

  it('drops housekeeping, stub and empty categories', () => {
    expect(isTopicalCategory('Articles with short description')).toBe(false);
    expect(isTopicalCategory('Short description is different from Wikidata')).toBe(false);
    expect(isTopicalCategory('Gastropod stubs')).toBe(false);
    expect(isTopicalCategory('  ')).toBe(false);
  });
});

describe('isMaintenanceCategory', () => {
  it('flags administrative categories case-insensitively', () => {
    expect(isMaintenanceCategory('Articles with unsourced statements')).toBe(true);
    expect(isMaintenanceCategory('CS1 maint: others')).toBe(true);
    expect(isMaintenanceCategory('1990 births')).toBe(true);
    expect(isMaintenanceCategory('2020 deaths')).toBe(true);
    expect(isMaintenanceCategory('Established in 1990')).toBe(true);
    expect(isMaintenanceCategory('Use dmy dates from June 2020')).toBe(true);
    expect(isMaintenanceCategory('CS1: unfit URL')).toBe(true);
    expect(isMaintenanceCategory('Articles containing French-language text')).toBe(true);
    expect(isMaintenanceCategory('All stub articles')).toBe(true);
  });

  it('keeps topical categories', () => {
    expect(isMaintenanceCategory('Quantum Physicists')).toBe(false);
    expect(isMaintenanceCategory('Histoire')).toBe(false);
    expect(isMaintenanceCategory('Renaissance art')).toBe(false);
    expect(isMaintenanceCategory('21st-century American male actors')).toBe(false);
  });
});

describe('whole words', () => {
  it('keeps subjects that only contain a housekeeping word', () => {
    for (const name of [
      "Men's association football midfielders",
      "American men's basketball players",
      'English football managers',
      'All-American college football players',
      'All Elite Wrestling personnel',
      'House plants',
      'Members of the House of Commons of Canada',
      'Fictional characters who use magic',
      'Software using the MIT license',
      'Lists of minor planets by number',
      'Languages of Kenya',
      'Songs with lyrics by Bernie Taupin',
    ])
      expect(isMaintenanceCategory(name), name).toBe(false);
  });

  it('drops housekeeping that names no article or page', () => {
    for (const name of [
      'Album chart called without album',
      'Single chart usages for Billboardhot100',
      'Certification Table Entry usages for Japan',
      'Rotten Tomatoes ID same as Wikidata',
      'Taxonbars with 20–24 taxon IDs',
      'Year of birth unknown',
      'Place of death missing',
      'Infobox road maps tracking category',
      "S-aft: 'after' parameter includes the word 'incumbent'",
      'Drugs missing an ATC code',
      'Incomplete lists from August 2008',
      'Works with IMSLP links',
      'All accuracy disputes',
      'Noindexed articles',
    ])
      expect(isMaintenanceCategory(name), name).toBe(true);
  });
});

describe('isCollectionSetCategory', () => {
  it('allows only the curated, reviewed set titles', () => {
    expect(isCollectionSetCategory('21st-century American Jews')).toBe(false);
    expect(isCollectionSetCategory('American people of Irish descent')).toBe(false);
    expect(isCollectionSetCategory('20th-century atheists')).toBe(false);
    expect(isCollectionSetCategory('20th-century Roman Catholics')).toBe(false);
    expect(isCollectionSetCategory('Cheeseboard of the World')).toBe(true);
    expect(isCollectionSetCategory('Cheeses')).toBe(false);
    expect(isCollectionSetCategory('Battles of World War II')).toBe(false);
    expect(isCollectionSetCategory('Naval battles of World War II involving Japan')).toBe(false);
    expect(isCollectionSetCategory('Dinosaur species')).toBe(false);
    expect(isCollectionSetCategory('Dinosaur genera')).toBe(false);
    expect(isCollectionSetCategory('Dinosaurs')).toBe(false);
    expect(isCollectionSetCategory('Pantheons of the World')).toBe(true);
    expect(isCollectionSetCategory('Roman pantheon')).toBe(false);
    expect(isCollectionSetCategory('Science')).toBe(false);
    expect(isCollectionSetCategory('Pantheons of the World ')).toBe(true);
    expect(isCollectionSetCategory('Celtic pantheon')).toBe(false);
    expect(isCollectionSetCategory('Celtic gods')).toBe(false);
    expect(isCollectionSetCategory('Celtic goddesses')).toBe(false);
    expect(CURATED_COLLECTION_SET_TITLES).toHaveLength(158);
  });
});

describe('categoryPopularity', () => {
  it('sums member pageviews per topical category', () => {
    const totals = categoryPopularity([
      { categories: ['Physics', '1990 births'], pageviews: 1000 },
      { categories: ['Physics', 'Nobel laureates'], pageviews: 3000 },
    ]);
    expect(totals.get('Physics')).toBe(4000);
    expect(totals.get('Nobel laureates')).toBe(3000);
    expect(totals.has('1990 births')).toBe(false);
  });

  it('treats hostile pageviews as zero and skips blanks', () => {
    const totals = categoryPopularity([
      { categories: ['Physics', '  '], pageviews: NaN },
      { categories: ['Physics'], pageviews: -50 },
    ]);
    expect(totals.get('Physics')).toBe(0);
  });
});

describe('primaryCategoryFor', () => {
  const popularity = new Map([
    ['Physics', 4000],
    ['Nobel laureates', 9000],
  ]);

  it('picks the highest-popularity non-maintenance category', () => {
    expect(primaryCategoryFor(['Physics', 'Nobel laureates', '1990 births'], popularity)).toBe(
      'Nobel laureates',
    );
  });

  it('breaks ties alphabetically, independent of input order', () => {
    const tied = new Map([
      ['Zulu', 100],
      ['Alpha', 100],
    ]);
    expect(primaryCategoryFor(['Zulu', 'Alpha'], tied)).toBe('Alpha');
    expect(primaryCategoryFor(['Alpha', 'Zulu'], tied)).toBe('Alpha');
  });

  it('returns null when nothing qualifies', () => {
    expect(primaryCategoryFor([], popularity)).toBeNull();
    expect(primaryCategoryFor(['1990 births', 'CS1 errors'], popularity)).toBeNull();
  });

  it('treats unknown categories as zero popularity, not as errors', () => {
    expect(primaryCategoryFor(['Uncharted topic'], popularity)).toBe('Uncharted topic');
  });
});
