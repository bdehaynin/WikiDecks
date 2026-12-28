// @vitest-environment jsdom
/**
 * components/achievements-view.test.tsx
 * ---------------------------------------------------------------------------
 * The list sorts achievements by what the player can do (ready, in progress,
 * not started, done) and opens on a few of them, and one "Claim all" collects achievements and weekly
 * quests together. Claims credit coins, and the Treasury (wealth) bar reads
 * the coin balance, so a claim moves that bar straight away.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AchievementsView } from './achievements-view';
import { RewardsShell } from './rewards-shell';

const mocks = vi.hoisted(() => ({
  claimAchievement: vi.fn(),
  claimAllAchievements: vi.fn(),
  claimWeeklyQuest: vi.fn(),
  getAchievementProgress: vi.fn(),
  getWeeklyQuests: vi.fn(),
  notify: vi.fn(),
  setCoins: vi.fn(),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-1' } }, status: 'authenticated' }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/rewards' }));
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
  claimWeeklyQuest: mocks.claimWeeklyQuest,
  errorMessage: (_cause: unknown, fallback: string) => fallback,
  getAchievementProgress: mocks.getAchievementProgress,
  getWeeklyQuests: mocks.getWeeklyQuests,
}));
vi.mock('@/lib/use-visible-polling', async () => {
  const { useEffect } = await import('react');
  return {
    useVisiblePolling: (task: () => Promise<void>, _ms: number, enabled = true) => {
      useEffect(() => {
        if (enabled) void task();
      }, [task, enabled]);
    },
  };
});
vi.mock('./player-provider', () => ({
  usePlayer: () => ({ setCoins: mocks.setCoins, refresh: vi.fn() }),
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('./wikicoin-icon', () => ({ WikicoinIcon: () => null }));

function entry(overrides: Record<string, unknown>) {
  return {
    description: '',
    claimed: false,
    series: null,
    href: '/battle',
    detail: null,
    ...overrides,
  };
}

const quest = (id: string, progress: number, claimed = false) => ({
  id,
  title: `Quest ${id}`,
  hint: 'Hint',
  href: '/battle',
  goal: 1,
  coins: 40,
  progress,
  done: progress >= 1,
  claimed,
});

function questBoard(overrides: Record<string, unknown> = {}) {
  return {
    weekKey: '2026-12-14',
    resetInMs: 4 * 86_400_000,
    quests: [quest('win_battles', 0), quest('bid_auctions', 0), quest('send_trade', 0)],
    bonus: { coins: 60, ready: false, claimed: false },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getWeeklyQuests.mockResolvedValue(questBoard());
  mocks.getAchievementProgress.mockResolvedValue({
    entries: [
      entry({
        code: 'WINS_5',
        name: 'Duelist',
        category: 'battles',
        series: 'wins',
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
        series: 'trades',
        href: '/trades',
        rewardWB: 35,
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
      entry({
        code: 'SELL_LEGENDARY',
        name: 'Big Sale',
        category: 'auctions',
        href: '/collection',
        rewardWB: 100,
        target: 1,
        progress: 0,
        percent: 0,
        unlocked: false,
      }),
      entry({
        code: 'FIRST_SUPER_RARE',
        name: 'Shiny',
        category: 'collection',
        series: 'super_rare',
        rewardWB: 25,
        target: 1,
        progress: 1,
        percent: 100,
        unlocked: true,
        claimed: true,
      }),
    ],
  });
});

afterEach(() => cleanup());

function renderTab() {
  return render(
    <RewardsShell>
      <AchievementsView />
    </RewardsShell>,
  );
}

function treasuryBar() {
  return screen.getByRole('progressbar', { name: 'Treasury progress' });
}

function rowNames() {
  const list = within(screen.getByRole('region', { name: 'Achievements' })).getByRole('list');
  return within(list)
    .getAllByRole('heading')
    .map((heading) => heading.textContent);
}

describe('AchievementsView layout', () => {
  it('sorts rows by what the player can do next', async () => {
    renderTab();
    await waitFor(() => expect(screen.getByText('Treasury')).toBeTruthy());

    expect(rowNames()).toEqual(['Duelist', 'Trader', 'Treasury', 'Big Sale', 'Shiny']);
    expect(screen.getByText('2,700 of 3,000')).toBeTruthy();
    expect(screen.getByText('1 of 5')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go: Big Sale' }).getAttribute('href')).toBe(
      '/collection',
    );
  });

  it('opens on six rows, with the rest behind Show all', async () => {
    mocks.getAchievementProgress.mockResolvedValue({
      entries: Array.from({ length: 9 }, (_, index) =>
        entry({
          code: `GOAL_${index}`,
          name: `Goal ${index}`,
          category: 'battles',
          rewardWB: 10,
          target: 1,
          progress: 0,
          percent: 0,
          unlocked: false,
        }),
      ),
    });
    renderTab();
    fireEvent.click(await screen.findByRole('button', { name: 'Show all 9' }));
    expect(rowNames()).toHaveLength(9);
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(rowNames()).toHaveLength(6);
  });

  it('filters by category', async () => {
    renderTab();
    await waitFor(() => expect(screen.getByText('Duelist')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /trading/i }));

    expect(screen.queryByText('Duelist')).toBeNull();
    expect(screen.getByText('Trader')).toBeTruthy();
  });
});

describe('AchievementsView claims', () => {
  it('moves the Treasury bar to the new balance after a single claim', async () => {
    mocks.claimAchievement.mockResolvedValue({ code: 'WINS_5', rewardWB: 50, coins: 2750 });
    renderTab();
    await waitFor(() => expect(treasuryBar().getAttribute('aria-valuenow')).toBe('2700'));

    fireEvent.click(screen.getByRole('button', { name: /claim duelist/i }));

    await waitFor(() => expect(treasuryBar().getAttribute('aria-valuenow')).toBe('2750'));
    expect(screen.getByText('2,750 of 3,000')).toBeTruthy();
    expect(mocks.setCoins).toHaveBeenCalledWith(2750);
  });

  it('unlocks Treasury as soon as claim all lifts the balance past its target', async () => {
    mocks.claimAllAchievements.mockResolvedValue({
      claimed: ['WINS_5', 'TRADES_5'],
      totalWB: 85,
      coins: 3150,
    });
    renderTab();
    await waitFor(() => expect(treasuryBar()).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /claim all/i }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /claim treasury/i })).toBeTruthy(),
    );
  });

  it('collects finished quests and the bonus with claim all', async () => {
    const finished = questBoard({
      quests: [quest('win_battles', 1), quest('bid_auctions', 1), quest('send_trade', 1)],
      bonus: { coins: 60, ready: true, claimed: false },
    });
    mocks.getWeeklyQuests.mockResolvedValue(finished);
    mocks.claimAllAchievements.mockResolvedValue({
      claimed: ['WINS_5', 'TRADES_5'],
      totalWB: 85,
      coins: 2785,
    });
    mocks.claimWeeklyQuest.mockImplementation(async (id: string) => ({
      claimId: `c-${id}`,
      coins: id === 'bonus' ? 60 : 40,
      balance: 3000,
    }));
    renderTab();
    await waitFor(() => expect(screen.getByText(/6 rewards ready/)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /claim all/i }));

    await waitFor(() => expect(mocks.claimWeeklyQuest).toHaveBeenCalledTimes(4));
    expect(mocks.claimWeeklyQuest.mock.calls.map(([id]) => id)).toEqual([
      'win_battles',
      'bid_auctions',
      'send_trade',
      'bonus',
    ]);
    await waitFor(() =>
      expect(mocks.notify).toHaveBeenCalledWith(
        '+265 WikiCoins claimed from 6 rewards.',
        'success',
      ),
    );
  });
});
