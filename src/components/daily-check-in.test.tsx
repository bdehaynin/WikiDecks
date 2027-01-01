// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DailyCheckInChip, DailyCheckInPanel, StreakTrack } from './daily-check-in';
import type { DailyCheckInView } from '@/lib/server/daily-check-in';

const mocks = vi.hoisted(() => ({
  claimDailyCheckIn: vi.fn(),
  discoverCard: vi.fn(),
  getDailyCheckIn: vi.fn(),
  getWishlistStatus: vi.fn(),
  listAuctions: vi.fn(),
  notify: vi.fn(),
  wantWishlistCard: vi.fn(),
  setCoins: vi.fn(),
}));

vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated' }) }));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('@/lib/api-client', () => ({
  claimDailyCheckIn: mocks.claimDailyCheckIn,
  discoverCard: mocks.discoverCard,
  errorMessage: (_cause: unknown, fallback: string) => fallback,
  getDailyCheckIn: mocks.getDailyCheckIn,
  getWishlistStatus: mocks.getWishlistStatus,
  listAuctions: mocks.listAuctions,
  toDisplayCard: (card: unknown) => card,
  wantWishlistCard: mocks.wantWishlistCard,
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ setCoins: mocks.setCoins }) }));
vi.mock('./cards/card-details-modal', () => ({
  CardDetailsModal: ({
    card,
    onClose,
  }: {
    card: { displayTitle: string };
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label={`Details: ${card.displayTitle}`}>
      <button type="button" onClick={onClose}>
        Close details
      </button>
    </div>
  ),
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));

const view: DailyCheckInView = {
  day: '2026-12-16',
  status: {
    claimedToday: false,
    streak: 2,
    best: 4,
    nextDay: 3,
    nextReward: 15,
    usesGrace: false,
    graceAvailable: true,
  },
  cardOfTheDay: {
    title: 'Halley’s Comet',
    displayTitle: 'Halley’s Comet',
    extract: '',
    owned: true,
  },
  ownedBonus: 15,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.discoverCard.mockRejectedValue(new Error('not a card'));
  mocks.listAuctions.mockResolvedValue({ auctions: [] });
  mocks.getWishlistStatus.mockResolvedValue({ cardId: 'c1', wished: false, notify: true });
});
afterEach(cleanup);

describe('DailyCheckInChip', () => {
  const wakeUp = () => fireEvent(document, new Event('visibilitychange'));

  it('stays when the phone wakes up before its connection, then offers the new day', async () => {
    // The stored day is long over, so every wake-up asks again.
    mocks.getDailyCheckIn.mockResolvedValueOnce(view);
    render(<DailyCheckInChip />);
    expect(await screen.findByRole('button', { name: 'Day 3 · Check in' })).toBeTruthy();

    mocks.getDailyCheckIn.mockRejectedValueOnce(new Error('offline'));
    await act(async () => void wakeUp());
    expect(screen.getByRole('button', { name: 'Day 3 · Check in' })).toBeTruthy();

    mocks.getDailyCheckIn.mockResolvedValueOnce({
      ...view,
      status: { ...view.status, streak: 3, nextDay: 4 },
    });
    await act(async () => void wakeUp());
    expect(screen.getByRole('button', { name: 'Day 4 · Check in' })).toBeTruthy();
  });

  it('asks again when the first read failed', async () => {
    mocks.getDailyCheckIn.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(view);
    render(<DailyCheckInChip />);
    await act(async () => {});
    expect(screen.queryByRole('button')).toBeNull();
    await act(async () => void wakeUp());
    expect(screen.getByRole('button', { name: 'Day 3 · Check in' })).toBeTruthy();
  });
});

describe('DailyCheckInPanel', () => {
  it('shows the card of the day and checks in', async () => {
    const onChange = vi.fn();
    mocks.claimDailyCheckIn.mockResolvedValue({
      ok: true,
      day: 3,
      reward: 15,
      bonus: 15,
      usedGrace: false,
      coins: 530,
      status: { ...view.status, claimedToday: true, streak: 3, nextDay: 4, nextReward: 15 },
    });
    render(<DailyCheckInPanel view={view} onChange={onChange} />);
    expect(screen.getByText('Card of the day')).toBeTruthy();
    expect(screen.getByText(/In your collection/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check in · +30 WikiCoins' }));
    await waitFor(() => expect(mocks.setCoins).toHaveBeenCalledWith(530));
    // The window says it: a toast would sit behind it.
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ status: expect.objectContaining({ claimedToday: true }) }),
    );
  });

  it('has nothing left to press once today is done', () => {
    render(
      <DailyCheckInPanel
        view={{ ...view, status: { ...view.status, claimedToday: true, nextDay: 4 } }}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Day 2: 10 WikiCoins, done')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Check in/ })).toBeNull();
  });
});

describe('Card of the day', () => {
  const title = 'For Your Eyes Only (short story collection)';
  const face = {
    id: 'c1',
    wikiTitle: title,
    displayTitle: title,
    snippet: 'Collection of short stories by Ian Fleming',
    imageUrl: null,
    rarity: 'RARE',
    rarityLabel: 'R',
    raritySlug: 'rare',
    atk: 5573,
    def: 9502,
    power: 15075,
    categories: [],
    isSensitive: false,
  };

  it('shows the whole title and opens the card details on click', async () => {
    mocks.discoverCard.mockResolvedValue({ card: face, created: false });
    render(
      <DailyCheckInPanel
        view={{ ...view, cardOfTheDay: { title, displayTitle: title, extract: '', owned: false } }}
        onChange={vi.fn()}
      />,
    );

    const card = await screen.findByRole('button', {
      name: `View details for ${title}, the card of the day`,
    });
    const heading = card.querySelector('h3');
    expect(heading?.textContent).toBe(title);
    expect(heading?.className).not.toContain('line-clamp');

    fireEvent.click(card);
    expect(screen.getByRole('dialog', { name: `Details: ${title}` })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close details' }));
    expect(screen.queryByRole('dialog', { name: `Details: ${title}` })).toBeNull();
  });

  it('links to the market when someone sells the card', async () => {
    mocks.discoverCard.mockResolvedValue({ card: face, created: false });
    mocks.listAuctions.mockResolvedValue({ auctions: [{ card: { wikiTitle: title } }] });
    render(
      <DailyCheckInPanel
        view={{ ...view, cardOfTheDay: { title, displayTitle: title, extract: '', owned: false } }}
        onChange={vi.fn()}
      />,
    );
    const link = await screen.findByRole('link', { name: 'See auctions' });
    expect(link.getAttribute('href')).toContain('/auctions?q=');
    expect(screen.queryByRole('button', { name: /add to wishlist/i })).toBeNull();
  });

  it('offers the wishlist when nobody sells the card', async () => {
    mocks.discoverCard.mockResolvedValue({ card: face, created: false });
    mocks.wantWishlistCard.mockResolvedValue({ cardId: 'c1', displayTitle: title });
    render(
      <DailyCheckInPanel
        view={{ ...view, cardOfTheDay: { title, displayTitle: title, extract: '', owned: false } }}
        onChange={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: /add to wishlist/i }));
    await waitFor(() => expect(mocks.wantWishlistCard).toHaveBeenCalledWith('c1'));
    expect(await screen.findByText('On your wishlist')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'See auctions' })).toBeNull();
  });
});

describe('StreakTrack', () => {
  it('fills done days and marks today', () => {
    render(<StreakTrack streak={2} claimedToday={false} />);
    expect(screen.getByLabelText('Day 2: 10 WikiCoins, done')).toBeTruthy();
    expect(screen.getByLabelText('Day 3: 15 WikiCoins, today')).toBeTruthy();
    expect(screen.getByLabelText('Day 7: 50 WikiCoins')).toBeTruthy();
  });

  it('starts a new week after day 7', () => {
    render(<StreakTrack streak={7} claimedToday={false} />);
    expect(screen.getByLabelText('Day 1: 10 WikiCoins, today')).toBeTruthy();
  });
});
