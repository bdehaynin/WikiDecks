// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as ApiClient from '@/lib/api-client';

const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  notify: vi.fn(),
  setCoins: vi.fn(),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  claimThemeAlbumStep: mocks.claim,
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('./player-provider', () => ({
  usePlayer: () => ({ coins: 100, setCoins: mocks.setCoins }),
}));

import { ThemeAlbum } from './themed-packs-panel';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const progress = (owned: number, albumClaimed: number[] = []) => ({
  slug: 'volcanoes',
  owned,
  dryPacks: 0,
  price: 120,
  albumClaimed,
});

describe('theme album', () => {
  it('shows each step as claimed, ready or still to go', () => {
    render(<ThemeAlbum slug="volcanoes" progress={progress(30, [10])} />);
    expect(screen.getByText('Claimed')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Claim' })).toHaveLength(1);
    expect(screen.getByText('20 to go')).toBeTruthy();
    expect(screen.getByText('Title: Volcanologist')).toBeTruthy();
  });

  it('pays a ready step and marks it claimed', async () => {
    mocks.claim.mockResolvedValue({ reward: 150, coins: 250, title: null });
    const onClaimed = vi.fn();
    render(<ThemeAlbum slug="volcanoes" progress={progress(30, [10])} onClaimed={onClaimed} />);
    fireEvent.click(screen.getByRole('button', { name: 'Claim' }));
    await waitFor(() => expect(mocks.setCoins).toHaveBeenCalledWith(250));
    expect(mocks.claim).toHaveBeenCalledWith('volcanoes', 25);
    expect(onClaimed).toHaveBeenCalled();
    expect(screen.getAllByText('Claimed')).toHaveLength(2);
  });
});
