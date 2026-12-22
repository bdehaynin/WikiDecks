'use client';

import { useEffect } from 'react';

import { catalogUrlSearch, type CatalogUrlState } from '@/lib/catalog-url-state';

/**
 * Mirrors the Catalog filters into the address bar without a navigation,
 * so reload, back and shared links keep them. Other query keys are dropped:
 * the Catalog owns its whole query string.
 */
export function useCatalogUrlSync(state: CatalogUrlState, active = true): void {
  const { q, sort, wishlist, hideOwned } = state;
  const rarityKey = state.rarities.join(',');
  useEffect(() => {
    if (!active) return;
    const search = catalogUrlSearch({
      q,
      sort,
      wishlist,
      hideOwned,
      rarities: rarityKey ? (rarityKey.split(',') as CatalogUrlState['rarities']) : [],
    });
    if (window.location.search === search) return;
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}`);
  }, [active, q, sort, wishlist, hideOwned, rarityKey]);
}
