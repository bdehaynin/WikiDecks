// @vitest-environment jsdom
/**
 * components/trade-up-panel.test.tsx
 * ---------------------------------------------------------------------------
 * Trade-up panel: the Legendary ceiling guardrail. Legendary cards have no
 * successor, so a Legendary-only shelf shows the ceiling notice instead of
 * a craftable selector; a Common shelf shows the craft line.
 */

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CollectionCard } from '@/lib/api-client';
import { TradeUpPanel } from './trade-up-panel';

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

vi.mock('@/lib/api-client', () => ({ getCollection: vi.fn() }));

import { getCollection } from '@/lib/api-client';

const mockedCollection = vi.mocked(getCollection);

function card(id: string, rarity: CollectionCard['rarity']): CollectionCard {
  return {
    id: `card-${id}`,
    userCardId: `copy-${id}`,
    wikiTitle: `Article ${id}`,
    displayTitle: `Article ${id}`,
    snippet: 'A real Wikipedia article.',
    imageUrl: null,
    rarity,
    rarityLabel: rarity,
    raritySlug: rarity.toLowerCase(),
    atk: 80,
    def: 127,
    power: 232,
    pageviews: 12_400,
    categories: ['Science'],
    pageUrl: `https://en.wikipedia.org/wiki/Article_${id}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    tags: [],
    inAuction: false,
    variant: { isFullArt: false, isShiny: false },
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TradeUpPanel Legendary ceiling', () => {
  it('explains the ceiling on a Legendary-only shelf', async () => {
    mockedCollection.mockResolvedValue({
      cards: [card('a', 'LEGENDARY'), card('b', 'LEGENDARY')],
      totalCount: 2,
      returnedCount: 2,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: 'player',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});
    expect(screen.getByRole('note').textContent).toMatch(/cannot be fused further/i);
    // Legendary has no successor chip.
    expect(screen.queryByRole('button', { name: /Legendary \(\d+\)/ })).toBeNull();
  });

  it('offers the craft line on a Common shelf', async () => {
    mockedCollection.mockResolvedValue({
      cards: [
        card('a', 'COMMON'),
        card('b', 'COMMON'),
        card('c', 'COMMON'),
        card('d', 'COMMON'),
        card('e', 'COMMON'),
      ],
      totalCount: 5,
      returnedCount: 5,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: 'player',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.getByRole('button', { name: /^Trade up$/ })).toBeTruthy();
  });
});
