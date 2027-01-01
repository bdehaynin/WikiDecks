// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));

import { buildSeasonRecap } from '@/lib/season-recap';
import { RecapSlides, RecapSummary } from './season-recap-story';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const recap = buildSeasonRecap({
  year: 2026,
  username: 'ada',
  cardsCollected: 42,
  uniqueOwned: 30,
  battlesWon: 2,
  tradesCompleted: 1,
  auctionsSold: 0,
  worldFirsts: 0,
  categories: ['Rivers', 'Rivers', 'Rivers'],
  firstCard: null,
  bestCard: null,
  joinedAt: '2026-11-02T10:00:00.000Z',
});

describe('RecapSlides', () => {
  it('starts on the intro and steps forward to the summary', () => {
    render(<RecapSlides recap={recap} />);
    expect(screen.getByRole('heading', { name: 'Your first season' })).toBeTruthy();
    const next = screen.getByRole('button', { name: 'Next slide' });
    for (let i = 1; i < recap.slides.length; i += 1) fireEvent.click(next);
    expect(screen.getByRole('button', { name: /Share my season/ })).toBeTruthy();
    expect(screen.getByText('ada')).toBeTruthy();
    expect(screen.getByText('Rivers')).toBeTruthy();
  });

  it('moves with the arrow keys', () => {
    render(<RecapSlides recap={recap} />);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('cards collected')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByRole('heading', { name: 'Your first season' })).toBeTruthy();
  });
});

describe('favorite corner', () => {
  it('stays a favorite corner when its name starts with "The"', () => {
    const fan = buildSeasonRecap({
      year: 2026,
      username: 'ada',
      cardsCollected: 42,
      uniqueOwned: 30,
      battlesWon: 0,
      tradesCompleted: 0,
      auctionsSold: 0,
      worldFirsts: 0,
      categories: ['The Beatles songs', 'The Beatles songs', 'The Beatles songs'],
      firstCard: null,
      bestCard: null,
      joinedAt: '2026-11-02T10:00:00.000Z',
    });
    render(<RecapSlides recap={fan} />);
    const next = screen.getByRole('button', { name: 'Next slide' });
    while (!screen.queryByText('The Beatles songs')) fireEvent.click(next);
    expect(screen.getByText('Favorite corner')).toBeTruthy();
    expect(screen.queryByText('This season you were')).toBeNull();
    while (!screen.queryByText('The Collector')) fireEvent.click(next);
    expect(screen.getByText('This season you were')).toBeTruthy();
  });
});

describe('tap zones', () => {
  it('lets a tap on the slide through to the zones, and gives the last slide its buttons', () => {
    const { container } = render(<RecapSlides recap={recap} />);
    const slide = () => container.querySelector('[aria-live="polite"]')!;
    const forward = () => container.querySelector('[data-tap-zone="forward"]');
    expect(slide().className).toContain('pointer-events-none');
    for (let i = 1; i < recap.slides.length; i += 1) fireEvent.click(forward()!);
    expect(forward()).toBeNull();
    expect(slide().className).not.toContain('pointer-events-none');
  });
});

describe('cards and cursor', () => {
  it('keeps the normal cursor on the tap zones', () => {
    const { container } = render(<RecapSlides recap={recap} />);
    const zones = container.querySelectorAll('[data-tap-zone]');
    expect(zones.length).toBe(2);
    zones.forEach((zone) => expect(zone.className).not.toMatch(/resize/));
  });

  it('shows a card upright, as a button that opens its details', () => {
    const withCard = buildSeasonRecap({
      year: 2026,
      username: 'ada',
      cardsCollected: 1,
      uniqueOwned: 1,
      battlesWon: 0,
      tradesCompleted: 0,
      auctionsSold: 0,
      worldFirsts: 0,
      categories: [],
      firstCard: {
        id: 'c1',
        wikiTitle: 'Nile',
        displayTitle: 'Nile',
        snippet: '',
        imageUrl: null,
        rarity: 'LEGENDARY',
        rarityLabel: 'Legendary',
        raritySlug: 'legendary',
        atk: 10,
        def: 10,
        power: 20,
        pageviews: 100,
        categories: [],
      } as never,
      bestCard: null,
      joinedAt: '2026-11-02T10:00:00.000Z',
    });
    const { container } = render(<RecapSlides recap={withCard} />);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    const button = screen.getByRole('button', { name: 'See Nile up close' });
    expect(button.className).toContain('pointer-events-auto');
    expect(container.innerHTML).not.toMatch(/rotate-\[-3deg\]/);
  });
});

describe('RecapSummary share', () => {
  it('copies the link to the recap page on a desktop', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(
      <RecapSummary
        recap={recap}
        shareCode="abc123def456-2026-0123456789abcdef"
        onReplay={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Share my season/ }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/recap/abc123def456-2026-0123456789abcdef`,
      ),
    );
  });
});
