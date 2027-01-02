// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { keepAnswer } from '@/lib/last-answer';
import type { BattleHub } from '@/lib/wiki-battle-client';

import { WikiBattleHub } from './wiki-battle-hub';

const session = { data: { user: { id: 'u-1', username: 'Ada' } }, status: 'authenticated' };
vi.mock('next-auth/react', () => ({ useSession: () => session }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/battle',
}));
vi.stubGlobal('fetch', () => new Promise(() => undefined));
afterEach(cleanup);

const quota = { used: 0, limit: 5, paidQuickMatches: 3 };
const group = (code: string, status: string, result: BattleHub['parties'][number]['result']) => ({
  code,
  status,
  players: 4,
  createdAt: '2027-01-02T10:00:00.000Z',
  result,
});

it('says how each past group battle ended', () => {
  const hub = {
    battles: [],
    parties: [
      group('AAAAA2', 'lobby', null),
      group('BBBBB2', 'finished', { rank: 1, winner: 'Ada', winners: 1 }),
      group('CCCCC2', 'finished', { rank: 3, winner: 'Bob', winners: 1 }),
      group('DDDDD2', 'finished', { rank: 1, winner: 'Ada', winners: 2 }),
      group('EEEEE2', 'finished', { rank: 1, winner: null, winners: 0 }),
      group('FFFFF2', 'cancelled', null),
    ],
    quickMatch: true,
    challengeQuota: quota,
    partyQuota: quota,
    ladder: null,
  } as unknown as BattleHub;
  keepAnswer('battles', 'u-1', hub);
  render(<WikiBattleHub />);
  const past = screen.getByText('Past group battles').closest('section')!;
  const lines = within(past)
    .getAllByRole('link')
    .map((link) => [link.getAttribute('href')!.slice(-6), link.textContent]);
  const text = Object.fromEntries(lines) as Record<string, string>;
  expect(lines).toHaveLength(5);
  expect(text.BBBBB2).toMatch(/^You won · 4 players.*Victory$/);
  expect(text.CCCCC2).toMatch(/^Bob won · 4 players.*#3 of 4$/);
  expect(text.DDDDD2).toMatch(/^2 players tied for first.*Victory$/);
  expect(text.EEEEE2).toMatch(/^Nobody scored.*Finished$/);
  expect(text.FFFFF2).toMatch(/^Group battle.*Cancelled$/);
  // A group still waiting keeps its code in view: others join with it.
  expect(screen.getByText('AAAAA2')).toBeTruthy();
});

it('tells a PRO player how many quick matches pay, not how many challenges they may send', () => {
  const hub = {
    battles: [],
    parties: [],
    quickMatch: true,
    challengeQuota: { used: 0, limit: 20, paidQuickMatches: 6 },
    partyQuota: quota,
    ladder: null,
  } as unknown as BattleHub;
  keepAnswer('battles', 'u-1', hub);
  render(<WikiBattleHub />);
  expect(screen.getByText(/The first 6 each day pay WikiCoins/)).toBeTruthy();
});
it('says nothing of quick matches while there is nobody to play one', () => {
  const hub = {
    battles: [],
    parties: [],
    quickMatch: false,
    challengeQuota: quota,
    partyQuota: quota,
    ladder: null,
  } as unknown as BattleHub;
  keepAnswer('battles', 'u-1', hub);
  render(<WikiBattleHub />);
  fireEvent.click(screen.getByRole('button', { name: 'How it works' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.queryByText(/Quick match/i)).toBeNull();
});

it('puts my move first, and the battle about to run out on top', () => {
  const battle = (id: string, yourMove: boolean, hour: string) => ({
    id,
    status: 'active',
    opponent: id,
    yourMove,
    createdAt: '2027-01-01T00:00:00.000Z',
    expiresAt: `2027-01-02T${hour}:00:00.000Z`,
  });
  keepAnswer('battles', 'u-1', {
    battles: [
      battle('later', true, '20'),
      battle('theirs', false, '05'),
      battle('soon', true, '10'),
    ],
    parties: [],
    quickMatch: true,
    challengeQuota: quota,
    partyQuota: quota,
    ladder: null,
  } as unknown as BattleHub);
  render(<WikiBattleHub />);
  const live = screen.getByText('Live battles').closest('section')!;
  expect(
    within(live)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href')),
  ).toEqual(['/battle/soon', '/battle/later', '/battle/theirs']);
});
