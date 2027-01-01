// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PublicInventoryCard } from '@/lib/api-client';
import { PlayerCardWindow } from './player-card-window';

const mocks = vi.hoisted(() => ({ notify: vi.fn(), refresh: vi.fn() }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/api-client', () => ({
  toDisplayCardFromInventory: (row: { card: unknown }) => row.card,
}));
vi.mock('./cards/card-details-modal', () => ({
  CardDetailsModal: ({ onTrade, portal }: { onTrade?: () => void; portal?: boolean }) => (
    <div role="dialog" data-portal={portal}>
      {onTrade ? (
        <button type="button" onClick={onTrade}>
          Offer a trade for it
        </button>
      ) : null}
    </div>
  ),
}));
vi.mock('./trade-proposal-modal', () => ({
  TradeProposalModal: ({
    receiverUsername,
    wanted,
    onCreated,
  }: {
    receiverUsername: string;
    wanted: PublicInventoryCard;
    onCreated: (outcome: string) => void;
  }) => (
    <button type="button" onClick={() => onCreated('ACCEPTED')}>
      Ask {receiverUsername} for {wanted.userCardId}
    </button>
  ),
}));

const card = (tradable: boolean) =>
  ({ userCardId: 'copy-1', tradable, card: { id: 'c', displayTitle: 'Moon' } }) as never;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PlayerCardWindow', () => {
  it('starts a trade for a friend’s card, outside the panel it was opened from', () => {
    const onClose = vi.fn();
    const onTraded = vi.fn();
    render(
      <section className="panel">
        <PlayerCardWindow
          card={card(true)}
          userId="u-pal"
          tradeWith="Pal"
          onClose={onClose}
          onTraded={onTraded}
        />
      </section>,
    );
    expect(screen.getByRole('dialog').dataset.portal).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Offer a trade for it' }));
    const offer = screen.getByRole('button', { name: 'Ask Pal for copy-1' });
    expect(offer.closest('.panel')).toBeNull();
    fireEvent.click(offer);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onTraded).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('offers no trade to a stranger, nor for a favorite or a card at auction', () => {
    const { rerender } = render(
      <PlayerCardWindow card={card(true)} userId="u" tradeWith={null} onClose={vi.fn()} />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<PlayerCardWindow card={card(false)} userId="u" tradeWith="Pal" onClose={vi.fn()} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
