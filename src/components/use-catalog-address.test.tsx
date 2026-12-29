// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { MouseEvent } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { getCard } from '@/lib/api-client';
import { catalogCardHref, DEFAULT_CATALOG_STATE } from '@/lib/catalog-url-state';

import { stayInCatalog, useCatalogAddress } from './use-catalog-address';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: Error) => cause.message,
  getCard: vi.fn(async (id: string) => ({ card: { id } })),
}));

const nepal = catalogCardHref({ id: 'nepal', displayTitle: 'Nepal' });
const onFilters = vi.fn();
const onCard = vi.fn();
const onError = vi.fn();
const go = (url: string) => window.history.pushState({ __NA: true, wdPlace: 'p' }, '', url);
const follow = () =>
  renderHook(() =>
    useCatalogAddress({ filters: DEFAULT_CATALOG_STATE, onFilters, onCard, onError }),
  );

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('opens the card of the address once, then leaves only its search there', async () => {
  go(nepal);
  const { rerender } = follow();
  expect(window.location.search).toBe('?q=Nepal');
  // The router must hear of the change, and the kept place must stay.
  expect(window.history.state).toEqual({ wdPlace: 'p' });
  rerender();
  await waitFor(() => expect(onCard).toHaveBeenCalledExactlyOnceWith({ id: 'nepal' }));
  expect(getCard).toHaveBeenCalledTimes(1);
});

it('follows a linked card opened from the Catalog itself, the same one twice too', async () => {
  go('/catalog');
  const { rerender } = follow();
  for (const times of [1, 2]) {
    go(nepal);
    rerender();
    rerender();
    await waitFor(() => expect(onCard).toHaveBeenCalledTimes(times));
    expect(onFilters).toHaveBeenLastCalledWith({ ...DEFAULT_CATALOG_STATE, q: 'Nepal' });
  }
});

it('says so when the card cannot be read, and drops one left behind by Back', async () => {
  vi.mocked(getCard).mockRejectedValueOnce(new Error('No such card.'));
  go(nepal);
  const { rerender } = follow();
  await waitFor(() => expect(onError).toHaveBeenCalledWith('No such card.'));
  expect(onCard).toHaveBeenCalledExactlyOnceWith(null);

  rerender();
  go(nepal);
  rerender();
  go('/catalog?q=K2');
  rerender();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(onCard).toHaveBeenCalledTimes(1);
});

it('takes over plain clicks inside the Catalog only', () => {
  const click = (keys = {}) => {
    const preventDefault = vi.fn();
    stayInCatalog({
      ...keys,
      preventDefault,
      currentTarget: { href: nepal },
    } as unknown as MouseEvent<HTMLAnchorElement>);
    return preventDefault.mock.calls.length > 0;
  };
  go('/collection');
  expect(click()).toBe(false);
  go('/catalog');
  expect(click({ ctrlKey: true })).toBe(false);
  expect(click()).toBe(true);
  expect(window.location.search).toBe('?q=Nepal&card=nepal');
});
