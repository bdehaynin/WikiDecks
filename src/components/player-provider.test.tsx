// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlayerProvider, usePlayer } from './player-provider';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-me' } }, status: 'authenticated' }),
}));
vi.mock('@/lib/api-client', () => ({ getCollection: vi.fn() }));

import { getCollection } from '@/lib/api-client';

const mockedCollection = vi.mocked(getCollection);
const balance = (coins: number) =>
  mockedCollection.mockResolvedValue({ coins, subscriptionTier: 'FREE', isPro: false } as never);

function Coins() {
  return <p>{usePlayer().coins} coins</p>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PlayerProvider', () => {
  it('reads the balance again when the player comes back to a page left open', async () => {
    balance(500);
    render(
      <PlayerProvider>
        <Coins />
      </PlayerProvider>,
    );
    await screen.findByText('500 coins');
    const back = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));

    // Spent on the phone meanwhile.
    balance(120);
    await back();
    expect(mockedCollection).toHaveBeenCalledTimes(1);

    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
    await back();
    await screen.findByText('120 coins');
    expect(mockedCollection).toHaveBeenCalledTimes(2);
  });
});
