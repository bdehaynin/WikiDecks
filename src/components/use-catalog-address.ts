'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import { useSearchParams } from 'next/navigation';

import { errorMessage, getCard } from '@/lib/api-client';
import {
  catalogUrlSearch,
  parseCatalogUrlState,
  type CatalogUrlState,
} from '@/lib/catalog-url-state';
import type { DisplayCard } from '@/lib/card-types';

/**
 * Click handler for a link to a card in the Catalog. Followed from the Catalog
 * itself, the address changes without asking the server for the same page
 * again: Next.js 15.5 loses about one such navigation in twenty-five, and the
 * click did nothing.
 */
export function stayInCatalog(event: MouseEvent<HTMLAnchorElement>): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (window.location.pathname !== '/catalog') return;
  event.preventDefault();
  window.history.pushState(null, '', event.currentTarget.href);
}

/**
 * Follows links to the Catalog while the Catalog is already on screen (a linked
 * card, a site search, Back), and opens the card of a `/catalog?card=…` link.
 * The filters the player changes are written by `useCatalogUrlSync`.
 */
export function useCatalogAddress({
  filters,
  onFilters,
  onCard,
  onError,
}: {
  filters: CatalogUrlState;
  onFilters: (filters: CatalogUrlState) => void;
  /** Null when the card could not be read. */
  onCard: (card: DisplayCard | null) => void;
  onError: (message: string) => void;
}): void {
  const search = useSearchParams()?.toString() ?? '';
  const first = useRef(true);
  /** The address this hook wrote itself, not a link to follow. */
  const written = useRef<string | null>(null);
  const asked = useRef(0);
  const latest = useRef({ filters, onFilters, onCard, onError });
  useEffect(() => {
    latest.current = { filters, onFilters, onCard, onError };
  });
  useEffect(() => {
    const own = written.current === search;
    written.current = null;
    if (own) return;
    const params = new URLSearchParams(search);
    if (!first.current) {
      const next = parseCatalogUrlState(Object.fromEntries(params));
      if (catalogUrlSearch(next) !== catalogUrlSearch(latest.current.filters))
        latest.current.onFilters(next);
    }
    first.current = false;
    const id = ++asked.current;
    const cardId = params.get('card');
    if (!cardId) return;

    // Out of the address, so a reload or Back does not open the window again.
    params.delete('card');
    const rest = params.toString();
    written.current = rest;
    // Without the router's own marks the router hears of the change, so the same
    // link opens the card a second time. The marks of other hooks stay.
    const { __NA, _N, ...marks } = (window.history.state ?? {}) as Record<string, unknown>;
    window.history.replaceState(marks, '', `${window.location.pathname}${rest && `?${rest}`}`);

    getCard(cardId)
      .then(({ card }) => {
        if (id === asked.current) latest.current.onCard(card);
      })
      .catch((cause) => {
        if (id !== asked.current) return;
        latest.current.onCard(null);
        latest.current.onError(errorMessage(cause, 'Could not load this card.'));
      });
  }, [search]);
  useEffect(
    () => () => {
      asked.current += 1;
    },
    [],
  );
}
