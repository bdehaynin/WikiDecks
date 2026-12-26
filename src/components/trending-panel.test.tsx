// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TrendingPanel } from './trending-panel';

vi.mock('@/lib/api-client', () => ({ getTrendingCards: vi.fn() }));
vi.mock('@/lib/settings', () => ({ useBlockedWords: () => [['spoiler']] }));

afterEach(cleanup);

const article = (title: string, rank: number, owned = false) => ({
  title,
  displayTitle: title,
  views: 1000,
  rank,
  owned,
});

describe('TrendingPanel', () => {
  it('lists owned trending cards first and hides blocked words', () => {
    render(
      <TrendingPanel
        trending={{
          bonus: 5,
          keys: new Set(),
          articles: [article('Jupiter', 1), article('Chess', 2, true), article('Spoiler', 3)],
        }}
      />,
    );
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Chess (in your collection)',
      'Jupiter',
    ]);
    // Chips open the card in the game, not on Wikipedia.
    expect(links[1]?.getAttribute('href')).toBe('/catalog?q=Jupiter');
    expect(links[1]?.getAttribute('target')).toBeNull();
    expect(screen.getByText('+5 WikiCoins per trending card when you win')).toBeTruthy();
    expect(screen.getByText(/You own 1 of today's trending cards/)).toBeTruthy();
  });

  it('renders nothing without data', () => {
    const { container } = render(<TrendingPanel trending={null} />);
    expect(container.innerHTML).toBe('');
  });
});
