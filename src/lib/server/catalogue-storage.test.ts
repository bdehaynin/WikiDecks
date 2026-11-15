import { describe, expect, it } from 'vitest';
import {
  AUTOMATED_CATALOGUE_MAX_BYTES,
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

  it('defaults to 700 MiB and accepts a positive CATALOGUE_MAX_MIB override', () => {
    expect(catalogueMaxBytes({})).toBe(AUTOMATED_CATALOGUE_MAX_BYTES);
    expect(catalogueMaxBytes({ CATALOGUE_MAX_MIB: '2048' })).toBe(2048 * 1024 ** 2);
    expect(catalogueMaxBytes({ CATALOGUE_MAX_MIB: ' 1500 ' })).toBe(1500 * 1024 ** 2);
  });

  it.each(['', '  ', 'abc', '0', '-5', 'Infinity', 'NaN'])(
    'falls back to the default for the invalid override %j',
    (value) => {
      expect(catalogueMaxBytes({ CATALOGUE_MAX_MIB: value })).toBe(AUTOMATED_CATALOGUE_MAX_BYTES);
    },
  );

  it('applies an explicit ceiling and still fails closed on bad measurements', () => {
    const ceiling = 1000 * 1024 ** 2;
    expect(hasCatalogueStorageHeadroom(900 * 1024 ** 2, 20, ceiling)).toBe(true);
    expect(hasCatalogueStorageHeadroom(ceiling, 20, ceiling)).toBe(false);
    expect(hasCatalogueStorageHeadroom(NaN, 20, ceiling)).toBe(false);
    expect(hasCatalogueStorageHeadroom(-1, 20, ceiling)).toBe(false);
  });
});
