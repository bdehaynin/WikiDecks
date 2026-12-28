// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeeklyQuestsPanel, formatQuestReset } from './weekly-quests-panel';

vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('./wikicoin-icon', () => ({ WikicoinIcon: () => null }));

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
  it('shows progress, a link for unfinished quests and claims a finished one', () => {
    const onClaim = vi.fn();
    render(
      <WeeklyQuestsPanel board={board as never} claiming={null} busy={false} onClaim={onClaim} />,
    );
    expect(screen.getByText('Win 2 battles')).toBeTruthy();
    expect(screen.getByText('2 of 3')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go: Bid on 2 auctions' })).toBeTruthy();
    expect(screen.getByText('Claimed')).toBeTruthy();
    expect(screen.getByText('Finish all three').closest('li')!.textContent).toContain('60');
    expect(screen.getByText('Claim within 4d 0h')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Claim Win 2 battles/ }));
    expect(onClaim).toHaveBeenCalledWith('win_battles');
  });
});

describe('formatQuestReset', () => {
  it('drops the days, then the hours, as the reset gets close', () => {
    expect(formatQuestReset(3 * 86_400_000 + 4 * 3_600_000)).toBe('3d 4h');
    expect(formatQuestReset(15 * 3_600_000 + 20 * 60_000)).toBe('15h');
    expect(formatQuestReset(40 * 60_000)).toBe('40m');
    expect(formatQuestReset(0)).toBe('1m');
  });
});
