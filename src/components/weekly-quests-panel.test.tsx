// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeeklyQuestsPanel } from './weekly-quests-panel';
import { claimWeeklyQuest, getWeeklyQuests } from '@/lib/api-client';

vi.mock('@/lib/api-client', () => ({
  getWeeklyQuests: vi.fn(),
  claimWeeklyQuest: vi.fn(),
  errorMessage: (_e: unknown, fallback: string) => fallback,
}));

const quest = (id: string, title: string, progress: number, goal: number, claimed = false) => ({
  id,
  title,
  hint: 'Hint',
  href: '/battle',
  goal,
  coins: 40,
  progress,
  done: progress >= goal,
  claimed,
});

const board = {
  weekKey: '2026-12-14',
  resetInMs: 4 * 86_400_000,
  quests: [
    quest('win_battles', 'Win 2 battles', 2, 2),
    quest('bid_auctions', 'Bid on 2 auctions', 1, 2),
    quest('send_trade', 'Send a trade offer', 1, 1, true),
  ],
  bonus: { coins: 60, ready: false, claimed: false },
};

afterEach(cleanup);

describe('WeeklyQuestsPanel', () => {
  it('shows progress, a link for unfinished quests and claims a finished one', async () => {
    vi.mocked(getWeeklyQuests).mockResolvedValue(board as never);
    vi.mocked(claimWeeklyQuest).mockResolvedValue({
      claimId: 'win_battles',
      coins: 40,
      balance: 90,
    });
    render(<WeeklyQuestsPanel />);
    expect(await screen.findByText('Win 2 battles')).toBeTruthy();
    expect(screen.getByText('2/3')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go' })).toBeTruthy();
    expect(screen.getByText('Claimed')).toBeTruthy();
    expect(screen.getByText(/60-coin bonus/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Claim Win 2 battles' }));
    await waitFor(() => expect(claimWeeklyQuest).toHaveBeenCalledWith('win_battles'));
  });
});
