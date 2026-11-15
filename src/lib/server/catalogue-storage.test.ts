import { describe, expect, it } from 'vitest';
import {
  CATALOGUE_GROWTH_BYTES_SQL,
  catalogueMaxBytes,
  hasCatalogueStorageHeadroom,
} from './catalogue-storage';

describe('catalogue storage guard', () => {
  it('measures only the tables the importers write, not the whole database', () => {
    expect(CATALOGUE_GROWTH_BYTES_SQL).toContain("to_regclass('public.cards')");
    expect(CATALOGUE_GROWTH_BYTES_SQL).toContain(
      "to_regclass('public.catalogue_article_previews')",
    );
    expect(CATALOGUE_GROWTH_BYTES_SQL).not.toContain('pg_database_size');
    expect(CATALOGUE_GROWTH_BYTES_SQL).not.toContain('themed_pack');
  });

  it('has no ceiling unless CATALOGUE_MAX_MIB is set', () => {
    expect(catalogueMaxBytes({})).toBe(Infinity);
    expect(catalogueMaxBytes({ CATALOGUE_MAX_MIB: '' })).toBe(Infinity);
    expect(catalogueMaxBytes({ CATALOGUE_MAX_MIB: '   ' })).toBe(Infinity);
    expect(catalogueMaxBytes({ CATALOGUE_MAX_MIB: '2048' })).toBe(2048 * 1024 ** 2);
    expect(catalogueMaxBytes({ CATALOGUE_MAX_MIB: ' 1500 ' })).toBe(1500 * 1024 ** 2);
  });

  it.each(['abc', '0', '-5', 'Infinity', 'NaN'])(
    'rejects the invalid ceiling %j instead of silently removing the cap',
    (value) => {
      expect(() => catalogueMaxBytes({ CATALOGUE_MAX_MIB: value })).toThrow(/CATALOGUE_MAX_MIB/);
    },
  );

  it('always has headroom without a ceiling, however large the tables are', () => {
    expect(hasCatalogueStorageHeadroom(500 * 1024 ** 3, 1000, Infinity)).toBe(true);
  });

  it('applies an explicit ceiling and still fails closed on bad measurements', () => {
    const ceiling = 1000 * 1024 ** 2;
    expect(hasCatalogueStorageHeadroom(900 * 1024 ** 2, 20, ceiling)).toBe(true);
    expect(hasCatalogueStorageHeadroom(ceiling, 20, ceiling)).toBe(false);
    for (const bad of [NaN, -1, Infinity])
      expect(hasCatalogueStorageHeadroom(bad, 20, Infinity)).toBe(false);
  });
});
