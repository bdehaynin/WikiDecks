// @vitest-environment jsdom
/**
 * components/trades-view.test.tsx
 * ---------------------------------------------------------------------------
 * Trade hub: pending incoming offers show accept, counter-offer, reject and
 * message actions plus per-side coin stakes; countering opens the editor
 * pre-filled with swapped roles.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ApiClient from '@/lib/api-client';
import type { TradeView } from '@/lib/api-client';
import { TradesView } from './trades-view';
import { PlayerProvider, usePlayer } from './player-provider';

const mocks = vi.hoisted(() => ({ notify: vi.fn() }));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-me', username: 'Me' } }, status: 'authenticated' }),
}));

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));

vi.mock('./trade-proposal-modal', () => ({
  TradeProposalModal: ({ counter }: { counter?: { tradeId: string } }) => (
    <div data-testid="counter-modal" data-trade={counter?.tradeId ?? ''} />
  ),
}));

// The details window has its own tests; here only what Trades hands it matters.
vi.mock('./cards/card-details-modal', () => ({
  CardDetailsModal: ({
    card,
    owner,
    portal,
  }: {
    card: { displayTitle: string };
    owner: { lockReason?: string | null } | null;
    portal?: boolean;
  }) => (
    <div
      role="dialog"
      aria-label={`Details for ${card.displayTitle}`}
      data-lock={owner?.lockReason ?? ''}
      data-portal={String(portal)}
    />
  ),
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  listTrades: vi.fn(),
  respondTrade: vi.fn(),
  getCollection: vi.fn(),
}));

import { ApiError, getCollection, listTrades, respondTrade } from '@/lib/api-client';

const mockedList = vi.mocked(listTrades);
const mockedRespond = vi.mocked(respondTrade);
const mockedCollection = vi.mocked(getCollection);

function PlayerBalance() {
  const { coins } = usePlayer();
  return <output aria-label="Player balance">{coins}</output>;
}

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
  };
}

function incoming(): TradeView {
  return {
    id: 't-1',
    status: 'PENDING',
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
  it('updates the shared balance after a coin-only trade is accepted without a reload', async () => {
    const trade = { ...incoming(), offeredCards: [], senderCoins: 2500 };
    mockedList
      .mockResolvedValueOnce({ incoming: [trade], outgoing: [], history: [] })
      .mockResolvedValueOnce({
        incoming: [],
        outgoing: [],
        history: [{ ...trade, status: 'ACCEPTED' }],
      });
    const collection = {
      cards: [],
      totalCount: 0,
      returnedCount: 0,
      userTags: [],
      userCollections: [],
      username: 'Me',
      subscriptionTier: 'FREE',
      isPro: false,
    };
    mockedCollection
      .mockResolvedValueOnce({ ...collection, coins: 0 })
      .mockResolvedValueOnce({ ...collection, coins: 2500 });
    let completeTrade!: (result: Awaited<ReturnType<typeof respondTrade>>) => void;
    mockedRespond.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          completeTrade = resolve;
        }),
    );
    render(
      <PlayerProvider>
        <PlayerBalance />
        <TradesView />
      </PlayerProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText('Player balance').textContent).toBe('0'));
    fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^accept trade$/i }));
    expect(mockedCollection).toHaveBeenCalledTimes(1);
    await act(async () => {
      completeTrade({
        tradeId: trade.id,
        status: 'ACCEPTED',
        invalidatedTrades: 0,
        invalidatedAuctions: 0,
      });
    });
    await waitFor(() => expect(screen.getByLabelText('Player balance').textContent).toBe('2500'));
    expect(screen.getByText('No incoming requests')).toBeTruthy();
  });

  it('shows accept, counter-offer, reject, message and the coin stake', async () => {
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: /^accept$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /counter-offer/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^reject$/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /message/i })).toBeTruthy();
    expect(screen.getByText('+50')).toBeTruthy();
  });

  it('shows coins you give without a plus sign', async () => {
    const trade = { ...incoming(), senderCoins: 0, receiverCoins: 20 };
    mockedList.mockResolvedValue({ incoming: [trade], outgoing: [], history: [] });
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getByText('20')).toBeTruthy();
    expect(screen.queryByText('+20')).toBeNull();
  });

  it('asks before accepting, then accepts through the respond endpoint', async () => {
    render(<TradesView />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
    expect(mockedRespond).not.toHaveBeenCalled();
    expect(screen.getByText(/cannot be undone/i)).toBeTruthy();
    expect(screen.getByText(/Grace Hopper/, { selector: 'p' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^accept trade$/i }));
    await act(async () => {});
    expect(mockedRespond).toHaveBeenCalledWith('t-1', 'ACCEPT');
    const done = screen.getByRole('dialog', { name: 'Trade completed' });
    expect(done.textContent).toContain('Ada Lovelace');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reloads the list when the offer was settled in the meantime', async () => {
    render(<TradesView />);
    await act(async () => {});
    mockedRespond.mockRejectedValueOnce(new ApiError(409, 'This offer is closed.', null));
    mockedList.mockResolvedValue({ incoming: [], outgoing: [], history: [] });
    fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^accept trade$/i }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^accept$/i })).toBeNull());
    expect(mocks.notify).toHaveBeenCalledWith('This offer is closed.');
  });

  it('keeps the offer when the accept dialog is cancelled', async () => {
    render(<TradesView />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    await act(async () => {});
    expect(mockedRespond).not.toHaveBeenCalled();
    expect(screen.queryByText(/cannot be undone/i)).toBeNull();
  });

  it('says which other offers and auctions the accept cancelled', async () => {
    mockedRespond.mockResolvedValueOnce({
      tradeId: 't-1',
      status: 'ACCEPTED',
      invalidatedTrades: 2,
      invalidatedAuctions: 1,
    });
    render(<TradesView />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^accept trade$/i }));
    await act(async () => {});
    expect(screen.getByRole('dialog').textContent).toContain(
      '2 other offers and 1 auction on those cards were cancelled.',
    );
  });

  it('opens the counter editor for the trade', async () => {
    render(<TradesView />);
    await act(async () => {});
    expect(screen.queryByTestId('counter-modal')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /counter-offer/i }));
    expect(screen.getByTestId('counter-modal').getAttribute('data-trade')).toBe('t-1');
  });

  it('opens the usual card details, outside the trade box', async () => {
    render(<TradesView />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'View details for Ada Lovelace' }));
    const theirs = screen.getByRole('dialog', { name: 'Details for Ada Lovelace' });
    expect(theirs.getAttribute('data-portal')).toBe('true');
    expect(theirs.getAttribute('data-lock')).toBe('');
  });

  it('shows my own offered copy as locked in the offer', async () => {
    render(<TradesView />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'View details for Grace Hopper' }));
    expect(
      screen.getByRole('dialog', { name: 'Details for Grace Hopper' }).getAttribute('data-lock'),
    ).toBe('Pending trade');
  });

  it('shows copies of one card once with a count, and no power total', async () => {
    const trade = { ...incoming(), status: 'ACCEPTED', resolvedAt: new Date().toISOString() };
    const copy = slot('copy-a', 'SENDER', 'Ada Lovelace');
    trade.offeredCards.push({ ...copy, userCardId: 'copy-a2' });
    mockedList.mockResolvedValue({ incoming: [], outgoing: [], history: [trade] });
    render(<TradesView />);
    await act(async () => {});
    // A settled trade starts as one line; Details unfolds it.
    expect(screen.getByText(/Ada Lovelace ×2, 50 WikiCoins/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show the trade with Pal' }));
    expect(screen.getAllByRole('button', { name: 'View details for Ada Lovelace' })).toHaveLength(
      1,
    );
    expect(screen.getByLabelText('2 copies')).toBeTruthy();
    expect(screen.getByText('You gave')).toBeTruthy();
    expect(screen.getByText('You received')).toBeTruthy();
    expect(screen.queryByText(/PWR/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hide the trade with Pal' }));
    expect(screen.getByRole('button', { name: 'Show the trade with Pal' })).toBeTruthy();
  });
});

describe('TradesView tabs and history', () => {
  it('opens the first tab that has offers in it', async () => {
    const sent = {
      ...incoming(),
      sender: { id: 'u-me', username: 'Me' },
      receiver: { id: 'u-pal', username: 'Pal' },
    };
    mockedList.mockResolvedValue({ incoming: [], outgoing: [sent], history: [] });
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: /sent/i }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Offer to')).toBeTruthy();
  });

  it('says in plain words how a past offer ended, and why', async () => {
    const expired = {
      ...incoming(),
      status: 'CANCELLED',
      receiverNote: 'Expired without an answer.',
      resolvedAt: new Date().toISOString(),
    };
    mockedList.mockResolvedValue({ incoming: [], outgoing: [], history: [expired] });
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getAllByText('Expired').length).toBeGreaterThan(0);
    expect(screen.getByText('No answer within 7 days.')).toBeTruthy();
    expect(screen.queryByText('CANCELLED')).toBeNull();
  });

  it('shows a settled gift as a small present with its note', async () => {
    const gift = {
      ...incoming(),
      status: 'ACCEPTED',
      senderNote: 'Merry Christmas!',
      senderCoins: 1,
      offeredCards: [],
      resolvedAt: new Date().toISOString(),
    };
    mockedList.mockResolvedValue({ incoming: [], outgoing: [], history: [gift] });
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getByText(/sent you 1 WikiCoin/)).toBeTruthy();
    expect(screen.getByText(/Merry Christmas!/)).toBeTruthy();
    expect(screen.queryByText('Completed')).toBeNull();
  });
});

describe('TradesView offer details', () => {
  it('links the partner and shows when the offer was sent, with no expiry', async () => {
    const trade = { ...incoming(), createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString() };
    mockedList.mockResolvedValue({ incoming: [trade], outgoing: [], history: [] });
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getByRole('link', { name: 'Pal' }).getAttribute('href')).toBe(
      '/profile?userId=u-pal',
    );
    expect(screen.getByText('Sent 2 days ago')).toBeTruthy();
    expect(screen.queryByText(/Expires/)).toBeNull();
  });

  it('tells the player what each card they would receive means for their collection', async () => {
    const trade = incoming();
    trade.offeredCards[0] = { ...trade.offeredCards[0]!, forYou: { owned: 0, onWishlist: true } };
    mockedList.mockResolvedValue({
      incoming: [
        trade,
        {
          ...incoming(),
          id: 't-2',
          offeredCards: [
            { ...slot('copy-c', 'SENDER', 'Alan Turing'), forYou: { owned: 3, onWishlist: false } },
          ],
        },
      ],
      outgoing: [],
      history: [],
    });
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getByText('On your wishlist')).toBeTruthy();
    expect(screen.getByText('New for you')).toBeTruthy();
    expect(screen.getByText('You own 3')).toBeTruthy();
  });

  it('shows a value check on a two-sided offer and a gift label on a one-sided one', async () => {
    const gift = {
      ...incoming(),
      id: 't-gift',
      senderCoins: 0,
      offeredCards: [slot('copy-g', 'SENDER', 'Gift card')],
    };
    mockedList.mockResolvedValue({ incoming: [incoming(), gift], outgoing: [], history: [] });
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getAllByTestId('trade-value-check')).toHaveLength(1);
    expect(screen.getByText('Gift')).toBeTruthy();
  });

  it('keeps the empty state plain: a title and New trade, no rules', async () => {
    mockedList.mockResolvedValue({ incoming: [], outgoing: [], history: [] });
    render(<TradesView />);
    await act(async () => {});
    expect(screen.getByText('No incoming requests')).toBeTruthy();
    expect(screen.queryByText(/days to accept/)).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    // The one beside the tabs: a second in the empty panel said the same thing twice.
    expect(screen.getAllByRole('button', { name: /new trade/i })).toHaveLength(1);
  });
});
