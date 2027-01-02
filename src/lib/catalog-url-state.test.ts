import { describe, expect, it } from 'vitest';

import {
  catalogUrlSearch,
  DEFAULT_CATALOG_STATE,
  parseCatalogUrlState,
  catalogIndexPath,
  catalogIndexSort,
} from './catalog-url-state';

describe('catalog address state', () => {
  it('keeps plain /catalog for the defaults', () => {
    expect(parseCatalogUrlState({})).toEqual(DEFAULT_CATALOG_STATE);
    expect(catalogUrlSearch(DEFAULT_CATALOG_STATE)).toBe('');
  });

  it('round-trips every filter', () => {
    const state = {
      q: 'Dune',
      rarities: ['RARE', 'LEGENDARY'] as const,
      sort: 'name-desc' as const,
      wishlist: true,
      hideOwned: true,
    };
    const search = catalogUrlSearch({ ...state, rarities: [...state.rarities] });
    expect(search).toBe('?q=Dune&rarity=rare%2Clegendary&sort=name-desc&wishlist=1&hideOwned=1');
    expect(parseCatalogUrlState(Object.fromEntries(new URLSearchParams(search)))).toEqual({
      ...state,
      rarities: ['RARE', 'LEGENDARY'],
    });
  });

  it('drops unknown rarities and sorts, and orders tiers on the ladder', () => {
    expect(
      parseCatalogUrlState({ rarity: 'legendary,mythic,COMMON,legendary', sort: 'price' }),
    ).toEqual({ ...DEFAULT_CATALOG_STATE, rarities: ['COMMON', 'LEGENDARY'] });
  });

  it('reads the first value of a repeated parameter and bounds the query', () => {
    const state = parseCatalogUrlState({ q: ['x'.repeat(300), 'y'], wishlist: ['1', '0'] });
    expect(state.q).toHaveLength(200);
    expect(state.wishlist).toBe(true);
  });
});

describe('what another app shares', () => {
  it('looks for the article of a Wikipedia address, wherever the app put it', () => {
    const url = 'https://en.m.wikipedia.org/wiki/Moon_(film)?wprov=sfla1';
    for (const shared of [
      { url },
      { text: url },
      { title: 'Moon', text: `Moon (film) - ${url}` },
    ]) {
      expect(parseCatalogUrlState(shared).q).toBe('Moon (film)');
    }
  });

  it('falls back on the words, and a typed search comes first', () => {
    expect(parseCatalogUrlState({ text: 'https://a.example/x', title: 'Solar eclipse' }).q).toBe(
      'Solar eclipse',
    );
    expect(parseCatalogUrlState({ text: 'blue whale' }).q).toBe('blue whale');
    expect(parseCatalogUrlState({ q: 'cat', text: 'dog' }).q).toBe('cat');
  });
});

describe('catalogIndexPath', () => {
  it('asks for what the filters say, with a sort the full catalog has', () => {
    const state = parseCatalogUrlState({ q: 'moon', rarity: 'legendary', sort: 'atk-desc' });
    expect(catalogIndexPath({ ...state, sort: catalogIndexSort(state.sort, state.q) })).toBe(
      '/api/catalog/index?q=moon&sort=best&rarities=LEGENDARY&limit=60',
    );
    expect(catalogIndexSort('def-asc', '')).toBe('rarity');
    expect(catalogIndexSort('best', '')).toBe('rarity');
    expect(catalogIndexSort('best', 'moon')).toBe('best');
    expect(catalogIndexSort('rarity', 'moon')).toBe('rarity');
    expect(catalogIndexSort('atk-asc', ' ')).toBe('atk-asc');
  });
});
