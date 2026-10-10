// @vitest-environment jsdom
/**
 * components/marketplace-view.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the auction house tabs: Market, My bids and My
 * listings are top-level tabs, and the market toolbar carries no "My
 * listings" checkbox anymore (the tab owns that slice).
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MarketplaceView } from './marketplace-view';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-me', username: 'Me' } }, status: 'authenticated' }),
}));

const mockedNotify = vi.fn();
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mockedNotify }) }));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

vi.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    readonly status: number;
    constructor(message: string, options: { status: number }) {
      super(message);
      this.status = options.status;
    }
  }
  return {
    ApiError,
    errorMessage: (cause: unknown, fallback: string) =>
      cause instanceof Error ? cause.message : fallback,
    buyoutAuction: vi.fn(),
    cancelAuction: vi.fn(),
    createAuction: vi.fn(),
    getCollection: vi.fn(),
    getMarketHistory: vi.fn(),
    getMarketStats: vi.fn(),
    getMyBids: vi.fn(),
    listAuctions: vi.fn(),
    placeAuctionBid: vi.fn(),
    settleAuctions: vi.fn(),
  };
});

import { getMarketStats, listAuctions, settleAuctions } from '@/lib/api-client';

const mockedSettle = vi.mocked(settleAuctions);
const mockedList = vi.mocked(listAuctions);
const mockedStats = vi.mocked(getMarketStats);

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  mockedSettle.mockResolvedValue({ settled: [], count: 0 });
  mockedList.mockResolvedValue({ auctions: [] });
  mockedStats.mockResolvedValue({
    summary: { activeListings: 0, endingSoon: 0, countByRarity: {}, floorByRarity: {} },
  } as never);
});

afterEach(() => {
  cleanup();
});

describe('MarketplaceView tabs', () => {
  it('renders the three section tabs', async () => {
    render(<MarketplaceView />);
    expect(await screen.findByRole('tab', { name: 'Market' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /my bids/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /my listings/i })).toBeTruthy();
  });

  it('drops the redundant listings checkbox from the toolbar', async () => {
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    expect(screen.queryByRole('checkbox', { name: /my listings/i })).toBeNull();
    // Sort and rarity chips stay.
    expect(screen.getByLabelText(/sort auctions/i)).toBeTruthy();
  });

  it('switches sections through the tabs', async () => {
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    fireEvent.click(screen.getByRole('tab', { name: /my listings/i }));
    expect(screen.getByRole('tab', { name: /my listings/i }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });
});
