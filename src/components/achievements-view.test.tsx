// @vitest-environment jsdom
/**
 * components/achievements-view.test.tsx
 * ---------------------------------------------------------------------------
 * Claims credit coins, and the Treasury (wealth) bar reads the coin balance,
 * so a claim moves that bar straight away instead of after a reload.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AchievementsView } from './achievements-view';

const mocks = vi.hoisted(() => ({
  claimAchievement: vi.fn(),
  claimAllAchievements: vi.fn(),
  getAchievementProgress: vi.fn(),
  notify: vi.fn(),
  setCoins: vi.fn(),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-1' } }, status: 'authenticated' }),
}));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    status = 500;
  },
  claimAchievement: mocks.claimAchievement,
  claimAllAchievements: mocks.claimAllAchievements,
  errorMessage: (_cause: unknown, fallback: string) => fallback,
  getAchievementProgress: mocks.getAchievementProgress,
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ setCoins: mocks.setCoins }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('./wikicoin-icon', () => ({ WikicoinIcon: () => null }));

function entry(overrides: Record<string, unknown>) {
  return {
    description: '',
    claimed: false,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAchievementProgress.mockResolvedValue({
    entries: [
      entry({
        code: 'WINS_5',
        name: 'Duelist',
        category: 'battles',
        rewardWB: 50,
        target: 5,
        progress: 5,
        percent: 100,
        unlocked: true,
      }),
      entry({
        code: 'TRADES_5',
        name: 'Trader',
        category: 'trading',
        rewardWB: 400,
        target: 5,
        progress: 5,
        percent: 100,
        unlocked: true,
      }),
      entry({
        code: 'WEALTH_3000',
        name: 'Treasury',
        category: 'wealth',
        rewardWB: 150,
        target: 3000,
        progress: 2700,
        percent: 90,
        unlocked: false,
      }),
    ],
  });
});

afterEach(() => cleanup());

function treasuryBar() {
  return screen.getByRole('progressbar', { name: 'Treasury progress' });
}

describe('AchievementsView Treasury progress', () => {
  it('moves the Treasury bar to the new balance after a single claim', async () => {
    mocks.claimAchievement.mockResolvedValue({ code: 'WINS_5', rewardWB: 50, coins: 2750 });
    render(<AchievementsView />);
    await waitFor(() => expect(treasuryBar().getAttribute('aria-valuenow')).toBe('90'));

    fireEvent.click(screen.getByRole('button', { name: /claim \+.*50/i }));

    await waitFor(() => expect(treasuryBar().getAttribute('aria-valuenow')).toBe('91'));
    expect(screen.getByText(/2,750\/3,000/)).toBeTruthy();
    expect(mocks.setCoins).toHaveBeenCalledWith(2750);
  });

  it('unlocks Treasury as soon as claim all lifts the balance past its target', async () => {
    mocks.claimAllAchievements.mockResolvedValue({
      claimed: ['WINS_5', 'TRADES_5'],
      totalWB: 450,
      coins: 3150,
    });
    render(<AchievementsView />);
    await waitFor(() => expect(treasuryBar()).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /claim all/i }));

    await waitFor(() => expect(treasuryBar().getAttribute('aria-valuenow')).toBe('100'));
    expect(screen.getByRole('button', { name: /claim \+.*150/i })).toBeTruthy();
  });
});
