// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SurpriseCard } from './surprise-card';

const mocks = vi.hoisted(() => ({
  getRandomCard: vi.fn(),
  notify: vi.fn(),
  address: '',
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.address),
}));
vi.mock('@/lib/api-client', () => ({
  getRandomCard: mocks.getRandomCard,
  errorMessage: (cause: Error) => cause.message,
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ isPro: false }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('./cards/card-details-modal', () => ({
  CardDetailsModal: ({
    card,
    onAnother,
    onClose,
  }: {
    card: { id: string };
    onAnother: () => void;
    onClose: () => void;
  }) => (
    <div role="dialog">
      {card.id}
      <button type="button" onClick={onAnother}>
        Another one
      </button>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));

const press = (name: string) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name })));
const shown = () => screen.queryByRole('dialog')?.firstChild?.textContent ?? null;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.address = '';
});

it('opens a random card, then another one in the same window', async () => {
  mocks.getRandomCard
    .mockResolvedValueOnce({ card: { id: 'moon' } })
    .mockResolvedValueOnce({ card: { id: 'tea' } });
  render(<SurpriseCard />);
  await press('Surprise me');
  expect(shown()).toBe('moon');
  await press('Another one');
  expect(shown()).toBe('tea');
  await press('Close');
  expect(shown()).toBeNull();
});

it('keeps the card on screen when the next one fails, and says so', async () => {
  mocks.getRandomCard
    .mockResolvedValueOnce({ card: { id: 'moon' } })
    .mockRejectedValueOnce(new Error('Offline'));
  render(<SurpriseCard />);
  await press('Surprise me');
  await press('Another one');
  expect(shown()).toBe('moon');
  expect(mocks.notify).toHaveBeenCalledWith('Offline', 'error');
});

it('stays closed when the answer comes after closing, and can be pressed again', async () => {
  let answer: (value: unknown) => void = () => {};
  mocks.getRandomCard
    .mockResolvedValueOnce({ card: { id: 'moon' } })
    .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    .mockResolvedValueOnce({ card: { id: 'rain' } });
  render(<SurpriseCard />);
  await press('Surprise me');
  await press('Another one');
  await press('Another one');
  expect(mocks.getRandomCard).toHaveBeenCalledTimes(2);
  await press('Close');
  await act(async () => answer({ card: { id: 'tea' } }));
  expect(shown()).toBeNull();
  await press('Surprise me');
  expect(shown()).toBe('rain');
});

it('makes room for a linked card followed from its window', async () => {
  mocks.getRandomCard.mockResolvedValueOnce({ card: { id: 'moon' } });
  const { rerender } = render(<SurpriseCard />);
  await press('Surprise me');
  mocks.address = 'card=earth';
  rerender(<SurpriseCard />);
  expect(shown()).toBeNull();
});
