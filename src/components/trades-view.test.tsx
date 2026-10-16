// @vitest-environment jsdom
/**
 * components/trades-view.test.tsx
 * ---------------------------------------------------------------------------
 * Trade hub: pending incoming offers show accept, counter-offer, reject and
 * message actions plus per-side coin stakes; countering opens the editor
 * pre-filled with swapped roles.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TradeView } from '@/lib/api-client';
import { TradesView } from './trades-view';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-me', username: 'Me' } }, status: 'authenticated' }),
}));

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
const { mockRefreshBalance } = vi.hoisted(() => ({ mockRefreshBalance: vi.fn(async () => {}) }));
vi.mock('./player-provider', () => ({
  usePlayer: () => ({ coins: 338, refresh: mockRefreshBalance }),
}));

vi.mock('./trade-proposal-modal', () => ({
  TradeProposalModal: ({ counter }: { counter?: { tradeId: string } }) => (
    <div data-testid="counter-modal" data-trade={counter?.tradeId ?? ''} />
  ),
}));

vi.mock('@/lib/api-client', () => ({ listTrades: vi.fn(), respondTrade: vi.fn() }));

import { listTrades, respondTrade } from '@/lib/api-client';

const mockedList = vi.mocked(listTrades);
const mockedRespond = vi.mocked(respondTrade);

function slot(userCardId: string, side: 'SENDER' | 'RECEIVER', title: string) {
  return {
    userCardId,
    side,
    card: {
      id: `card-${userCardId}`,
      wikiTitle: title,
      displayTitle: title,
      snippet: 'A real Wikipedia article.',
      imageUrl: null,
      rarity: 'RARE',
      rarityLabel: 'Rare',
      raritySlug: 'rare',
      atk: 80,
      def: 127,
      power: 232,
      pageviews: 900,
      isSensitive: false,
    },
    isShiny: false,
  };
}

function incoming(): TradeView {
  return {
    id: 't-1',
    status: 'PENDING',
    parentTradeId: null,
    sender: { id: 'u-pal', username: 'Pal' },
    receiver: { id: 'u-me', username: 'Me' },
    senderNote: null,
    receiverNote: null,
    senderCoins: 50,
    receiverCoins: 0,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    offeredCards: [
      slot('copy-a', 'SENDER', 'Ada Lovelace'),
      slot('copy-b', 'RECEIVER', 'Grace Hopper'),
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedList.mockResolvedValue({ incoming: [incoming()], outgoing: [], history: [] });
  mockedRespond.mockResolvedValue({
    tradeId: 't-1',
    status: 'ACCEPTED',
    invalidatedTrades: 0,
    invalidatedAuctions: 0,
  });
});

afterEach(() => {
  cleanup();
});

describe('TradesView incoming offers', () => {
  it('shows accept, counter-offer, reject, message and the coin stake', async () => {
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: /^accept$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /counter-offer/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^reject$/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /message/i })).toBeTruthy();
    expect(screen.getByText(/\+50 WikiCoins/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Trades' })).toBeTruthy();
    expect(screen.getByText('Manage trade offers with your friends.')).toBeTruthy();
    expect(screen.getByText('Pal offers')).toBeTruthy();
    expect(screen.getByText('In exchange for your cards')).toBeTruthy();
    expect(screen.getByRole('button', { name: /propose a trade/i })).toBeTruthy();
  });

  it('accepts through the respond endpoint', async () => {
    render(<TradesView />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
    await act(async () => {});
    expect(mockedRespond).toHaveBeenCalledWith('t-1', 'ACCEPT');
    expect(mockRefreshBalance).toHaveBeenCalledTimes(1);
  });

  it('opens the counter editor for the trade', async () => {
    render(<TradesView />);
    await act(async () => {});
    expect(screen.queryByTestId('counter-modal')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /counter-offer/i }));
    expect(screen.getByTestId('counter-modal').getAttribute('data-trade')).toBe('t-1');
  });
});
