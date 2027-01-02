// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';

import { CardPageActions } from './card-page-actions';

const session = vi.hoisted(() => ({ status: 'unauthenticated' }));
vi.mock('next-auth/react', () => ({ useSession: () => session }));
vi.mock('@/lib/api-client', () => ({ getOwnedCardCount: () => Promise.resolve({ count: 2 }) }));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ isPro: false }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./cards/card-details-modal', () => ({
  CardDetailsModal: ({ card }: { card: DisplayCard }) => <div role="dialog">{card.id}</div>,
}));

const card = { id: 'cmwhylaxk00dopr2cw79kk2v7', displayTitle: 'Ben Nevis' } as DisplayCard;

afterEach(cleanup);

it('offers visitors a pack before any account', () => {
  session.status = 'unauthenticated';
  render(<CardPageActions card={card} />);
  expect(screen.getByRole('link', { name: 'Open your first pack' }).getAttribute('href')).toBe(
    '/first-pack',
  );
  expect(screen.queryByRole('button', { name: 'Card details' })).toBeNull();
});

it('shows players their copies and opens the usual card details', async () => {
  session.status = 'authenticated';
  render(<CardPageActions card={card} />);
  expect(await screen.findByText('In your collection: 2 copies')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Card details' }));
  expect((await screen.findByRole('dialog')).textContent).toBe(card.id);
});
