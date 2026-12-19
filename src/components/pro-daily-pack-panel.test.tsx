// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProDailyPackPanel } from './pro-daily-pack-panel';
import type * as ApiClient from '@/lib/api-client';
const mock = vi.hoisted(() => ({
  player: vi.fn(),
  claim: vi.fn(),
  token: vi.fn(),
  status: vi.fn(),
}));
vi.mock('./player-provider', () => ({ usePlayer: mock.player }));
vi.mock('./turnstile-widget', () => ({
  useTurnstileChallenge: () => ({ requestTurnstileToken: mock.token }),
}));
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof ApiClient>()),
  claimProDailyPack: mock.claim,
  getProDailyPackStatus: mock.status,
}));
vi.mock('./booster-reveal', () => ({
  BoosterReveal: ({ onDone }: { onDone: () => void }) => (
    <button onClick={onDone}>Finish reveal</button>
  ),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mock.player.mockReturnValue({ isPro: true, isLoading: false });
  mock.status.mockResolvedValue({ nextClaimAt: null });
  mock.claim.mockResolvedValue({
    opening: { seed: 'test' },
    nextClaimAt: new Date(Date.now() + 86400000).toISOString(),
  });
});
afterEach(cleanup);
it('replaces the pack with the opening, then shows its cooldown', async () => {
  const onChange = vi.fn();
  render(<ProDailyPackPanel onOpeningChange={onChange} />);
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Open daily PRO pack' }).hasAttribute('disabled'),
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open daily PRO pack' }));
  await waitFor(() => expect(screen.getByText('Finish reveal')).toBeTruthy());
  expect(onChange).toHaveBeenCalledWith(true);
  expect(mock.token).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Finish reveal'));
  expect(onChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('button', { name: 'Open daily PRO pack' }).hasAttribute('disabled')).toBe(
    true,
  );
  expect(screen.getByText('Next pack:', { exact: false })).toBeTruthy();
});
it('offers the approved membership price to a free player', () => {
  mock.player.mockReturnValue({ isPro: false, isLoading: false });
  render(<ProDailyPackPanel />);
  expect(screen.getByRole('link', { name: 'Get PRO — $7.99 USD/month' }).getAttribute('href')).toBe(
    '/pro',
  );
  expect(screen.queryByRole('button', { name: 'Open daily PRO pack' })).toBeNull();
});
it('on the pack stage, shows only the action, without the framed blurb', async () => {
  render(<ProDailyPackPanel variant="stage" />);
  const open = await screen.findByRole('button', { name: 'Open daily PRO pack' });
  expect(open.textContent).toBe('Open');
  expect(screen.queryByText('Daily PRO Pack')).toBeNull();
  expect(screen.queryByText(/boosted rarity odds/)).toBeNull();
});
it('on the pack stage, offers PRO to a free player in the same place', () => {
  mock.player.mockReturnValue({ isPro: false, isLoading: false });
  render(<ProDailyPackPanel variant="stage" />);
  expect(screen.getByRole('link', { name: 'Get PRO — $7.99 USD/month' }).getAttribute('href')).toBe(
    '/pro',
  );
});
