// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));

import { buildSeasonRecap } from '@/lib/season-recap';
import { RecapSlides } from './season-recap-story';

afterEach(cleanup);

const recap = buildSeasonRecap({
  year: 2026,
  username: 'ada',
  cardsCollected: 42,
  uniqueOwned: 30,
  battlesWon: 2,
  tradesCompleted: 1,
  auctionsSold: 0,
  worldFirsts: 0,
  categories: ['Rivers', 'Rivers'],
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
