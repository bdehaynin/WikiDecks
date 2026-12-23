// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuildChestPanel } from './guild-chest-panel';
import { openGuildChest } from '@/lib/api-client';

vi.mock('@/lib/api-client', () => ({
  openGuildChest: vi.fn(),
  errorMessage: (_e: unknown, fallback: string) => fallback,
}));

const chest: ComponentProps<typeof GuildChestPanel>['chest'] = {
  weekKey: '2026-12-14',
  resetInMs: 2 * 86_400_000 + 3 * 3_600_000,
  goal: { kind: 'battles', label: 'win battles', unit: ['win', 'wins'] },
  target: 9,
  progress: 6,
  contribution: 2,
  chests: [
    { tier: 1, name: 'Bronze chest', needed: 3, coins: 25, reached: true, opened: true },
    { tier: 2, name: 'Silver chest', needed: 6, coins: 50, reached: true, opened: false },
    { tier: 3, name: 'Gold chest', needed: 9, coins: 100, reached: false, opened: false },
  ],
  topHelpers: [{ username: 'ada', amount: 4 }],
};

describe('GuildChestPanel', () => {
  beforeEach(() => vi.mocked(openGuildChest).mockReset());
  afterEach(cleanup);

  it('shows the shared goal, the chests and who helped', () => {
    render(<GuildChestPanel chest={chest} onOpened={() => undefined} />);
    expect(screen.getByText(/Together: win battles/)).toBeTruthy();
    expect(screen.getByText('6 / 9 wins')).toBeTruthy();
    expect(screen.getByText('Opened')).toBeTruthy();
    expect(screen.getByText(/Locked/)).toBeTruthy();
    expect(screen.getByText(/ada \(4\)/)).toBeTruthy();
  });

  it('opens a reached chest and says what it paid', async () => {
    vi.mocked(openGuildChest).mockResolvedValue({
      tier: 2,
      name: 'Silver chest',
      coins: 50,
      balance: 300,
    });
    const onOpened = vi.fn();
    render(<GuildChestPanel chest={chest} onOpened={onOpened} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() =>
      expect(screen.getByText(/Silver chest opened: \+50 WikiCoins/)).toBeTruthy(),
    );
    expect(openGuildChest).toHaveBeenCalledWith(2);
    expect(onOpened).toHaveBeenCalled();
  });

  it('asks members who have not helped yet to play first', () => {
    render(<GuildChestPanel chest={{ ...chest, contribution: 0 }} onOpened={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    expect(screen.getByText('Help this week to open it')).toBeTruthy();
  });
});
