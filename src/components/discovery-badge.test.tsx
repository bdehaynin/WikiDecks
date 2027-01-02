// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';
import { DiscoveryBadge, NewCardsLine, WantedLine } from './pack-opening-experience';

afterEach(cleanup);

const card = (extra: Partial<DisplayCard> = {}) => ({ id: 'x', ...extra }) as DisplayCard;

describe('DiscoveryBadge', () => {
  it('shows New for a first copy', () => {
    render(<DiscoveryBadge card={card({ newToCollection: true })} />);
    expect(screen.getByTestId('discovery-badge').textContent).toBe('New');
  });

  it('shows World first when nobody pulled it before', () => {
    render(<DiscoveryBadge card={card({ newToCollection: true, worldFirst: true })} />);
    expect(screen.getByTestId('discovery-badge').textContent).toBe('World first');
  });

  it('shows nothing for a duplicate', () => {
    render(<DiscoveryBadge card={card()} />);
    expect(screen.queryByTestId('discovery-badge')).toBeNull();
  });
});

describe('WantedLine', () => {
  it('names a friend who wishes for the card', () => {
    const { container, rerender } = render(<WantedLine wantedBy={{ name: 'Mira', others: 0 }} />);
    expect(container.textContent).toBe('Mira wants this card');
    rerender(<WantedLine wantedBy={{ name: 'Mira', others: 1 }} />);
    expect(container.textContent).toBe('Mira and 1 other want this card');
  });
});

describe('NewCardsLine', () => {
  it('counts new cards and world firsts', () => {
    render(
      <NewCardsLine
        cards={[
          card({ newToCollection: true }),
          card({ newToCollection: true, worldFirst: true }),
          card(),
        ]}
      />,
    );
    expect(screen.getByTestId('new-cards-line').textContent).toBe(
      '2 new cards for your collection · 1 world first',
    );
  });

  it('stays hidden when nothing is new', () => {
    render(<NewCardsLine cards={[card()]} />);
    expect(screen.queryByTestId('new-cards-line')).toBeNull();
  });
});
