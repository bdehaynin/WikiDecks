// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HallOfFameResponse, LadderResponse, WeeklyLeaderboard } from '@/lib/api-client';
import { RankingsView } from './rankings-view';
import { RewardsShell } from './rewards-shell';
import { RewardsView } from './rewards-view';

const mocks = vi.hoisted(() => ({
  getWeeklyLeaderboard: vi.fn(),
  getHallOfFame: vi.fn(),
  getLadderBoard: vi.fn(),
  getWeeklyQuests: vi.fn(),
  path: '/rewards',
  userId: 'me' as string | null,
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: mocks.userId ? { user: { id: mocks.userId } } : null,
    status: mocks.userId ? 'authenticated' : 'unauthenticated',
  }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.path,
}));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('./user-avatar', () => ({ UserAvatar: () => null }));
vi.mock('./player-provider', () => ({
  usePlayer: () => ({ setCoins: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {},
  getAchievementProgress: vi.fn(async () => ({ entries: [] })),
  getWeeklyQuests: mocks.getWeeklyQuests,
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  getWeeklyLeaderboard: mocks.getWeeklyLeaderboard,
  getHallOfFame: mocks.getHallOfFame,
  getLadderBoard: mocks.getLadderBoard,
}));

function weekly(overrides: Partial<WeeklyLeaderboard> = {}): WeeklyLeaderboard {
  return {
    guilds: [
      {
        guildId: 'g1',
        name: 'Keepers',
        memberCount: 4,
        playerCount: 4,
        cardCount: 80,
        score: 1500,
      },
    ],
    ...overrides,
  };
}

function famePlayer(rank: number | null, username: string, score: number, active = true) {
  return {
    rank,
    userId: username,
    username,
    avatar: null,
    avatarCard: null,
    cardCount: 120,
    duelsWon: 4,
    score,
    achievements: [],
    active,
  };
}

function fame(period: 'season' | 'all', players = [famePlayer(1, 'Ada', 900)]): HallOfFameResponse {
  return {
    fame: {
      period,
      season: '2026-12',
      seasonLabel: 'December 2026',
      endsAt: period === 'season' ? new Date(Date.now() + 86_400_000).toISOString() : null,
      players,
      legends: period === 'all' ? [famePlayer(null, 'OldTimer', 99_000, false)] : [],
      me: null,
      total: players.length,
    },
    friendIds: [],
  };
}

function ladderEntry(rank: number, username: string, rating: number) {
  return {
    rank,
    userId: username,
    username,
    rating,
    peak: rating + 10,
    games: 5,
    wins: 3,
    losses: 2,
    draws: 0,
    avatar: null,
    avatarCard: null,
  };
}

function ladder(): LadderResponse {
  return {
    ladder: {
      season: '2026-12',
      label: 'December 2026',
      endsAt: new Date(Date.now() + 2 * 86_400_000 + 3_600_000 + 60_000).toISOString(),
      entries: [ladderEntry(1, 'Ada', 1104), ladderEntry(2, 'Bo', 1040)],
      me: { ...ladderEntry(14, 'Me', 960), userId: 'me' },
      friends: [],
      myStartRating: null,
      previous: { label: 'November 2026', champions: [{ username: 'Cy', rating: 1300 }] },
    },
    friendIds: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userId = 'me';
  mocks.getWeeklyLeaderboard.mockResolvedValue(weekly());
  mocks.getHallOfFame.mockImplementation((period: 'season' | 'all') =>
    Promise.resolve(fame(period)),
  );
  mocks.getLadderBoard.mockResolvedValue(ladder());
  mocks.getWeeklyQuests.mockRejectedValue(new Error('no quests'));
  window.history.replaceState(null, '', '/rewards');
});
afterEach(cleanup);

function renderRewards() {
  mocks.path = '/rewards';
  return render(
    <RewardsShell>
      <RewardsView />
    </RewardsShell>,
  );
}

function renderRankings() {
  mocks.path = '/rewards/rankings';
  return render(
    <RewardsShell>
      <RankingsView />
    </RewardsShell>,
  );
}

describe('Rewards boards', () => {
  it('has two tabs and opens on the rewards, loading no ranking', async () => {
    mocks.getWeeklyQuests.mockResolvedValue({
      weekKey: '2026-12-14',
      resetInMs: 86_400_000,
      quests: [],
      bonus: { coins: 60, ready: false, claimed: false },
    });
    renderRewards();
    expect(await screen.findByRole('region', { name: 'Weekly quests' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Achievements' })).toBeTruthy();
    const tabs = within(screen.getByRole('navigation', { name: 'Rewards sections' }));
    expect(
      tabs.getAllByRole('link').map((tab) => [tab.textContent, tab.getAttribute('href')]),
    ).toEqual([
      ['Rewards', '/rewards'],
      ['Rankings', '/rewards/rankings'],
    ]);
    expect(tabs.getByRole('link', { current: 'page' }).textContent).toBe('Rewards');
    expect(mocks.getWeeklyLeaderboard).not.toHaveBeenCalled();
    expect(mocks.getHallOfFame).not.toHaveBeenCalled();
    expect(mocks.getLadderBoard).not.toHaveBeenCalled();
  });

  it('still shows the achievements when the quests cannot be read', async () => {
    renderRewards();
    expect(await screen.findByRole('region', { name: 'Achievements' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Weekly quests' })).toBeNull();
  });

  it('shows a 2-1-3 podium with free steps for the places nobody holds', async () => {
    renderRankings();
    const podium = await screen.findByRole('list', { name: 'Hall of Fame podium' });
    const steps = within(podium).getAllByRole('listitem');
    expect(steps.map((step) => step.className.match(/order-\d/)?.[0])).toEqual([
      'order-2',
      'order-1',
      'order-3',
    ]);
    expect(steps[0]!.textContent).toContain('Ada');
    expect(steps[1]!.textContent).toContain('Open place');
    expect(within(steps[1]!).getByRole('link', { name: 'Open packs' }).getAttribute('href')).toBe(
      '/pack',
    );
  });

  it('keeps my own row in view below the top of the board', async () => {
    mocks.getHallOfFame.mockResolvedValue(
      fame('season', [
        famePlayer(1, 'Ada', 2000),
        famePlayer(2, 'Bo', 1500),
        famePlayer(3, 'Cy', 1200),
        famePlayer(4, 'Di', 900),
        { ...famePlayer(9, 'Me', 400), userId: 'me' },
      ]),
    );
    renderRankings();
    const list = await screen.findByRole('list', { name: 'Hall of Fame' });
    expect(within(list).getByText('Me').closest('li')!.className).toContain('sticky');
  });

  it('invites players to a guild when no guild has enough players', async () => {
    mocks.getWeeklyLeaderboard.mockResolvedValue(weekly({ guilds: [] }));
    renderRankings();
    const guilds = await screen.findByRole('region', { name: 'Top guilds this week' });
    expect(guilds.textContent).toContain('Start or join a guild');
    expect(
      within(guilds)
        .getByRole('link', { name: /Go to Guilds/ })
        .getAttribute('href'),
    ).toBe('/guilds');
  });

  it('lists guilds with their player count', async () => {
    renderRankings();
    const guilds = await screen.findByRole('list', { name: 'Top guilds' });
    expect(guilds.textContent).toContain('Keepers');
    expect(guilds.textContent).toContain('4 players');
  });

  it("names last week's winners and what each player got", async () => {
    mocks.getWeeklyLeaderboard.mockResolvedValue(
      weekly({ guilds: [], lastWeek: [{ guildId: 'g2', name: 'Foxes', place: 1, coins: 100 }] }),
    );
    renderRankings();
    const winners = await screen.findByRole('list', { name: "Last week's winners" });
    expect(winners.textContent).toContain('Foxes');
    expect(winners.textContent).toContain('100 WikiCoins each');
  });

  it('narrows the boards to friends, keeping global ranks', async () => {
    mocks.getHallOfFame.mockResolvedValue({
      ...fame('season', [famePlayer(1, 'Ada', 2000), famePlayer(2, 'Bo', 1500)]),
      friendIds: ['Bo'],
    });
    renderRankings();
    await screen.findByRole('list', { name: 'Hall of Fame podium' });
    const hall = within(screen.getByRole('region', { name: 'Hall of Fame' }));
    fireEvent.click(hall.getByRole('button', { name: 'Friends' }));
    expect(screen.queryByRole('list', { name: 'Hall of Fame podium' })).toBeNull();
    const board = screen.getByRole('list', { name: 'Hall of Fame' });
    expect(board.textContent).toContain('Bo');
    expect(board.textContent).not.toContain('Ada');
    expect(within(board).getByLabelText(/^Rank 2/)).toBeTruthy();
  });

  it('suggests finding friends when the viewer has none', async () => {
    renderRankings();
    await screen.findByRole('list', { name: 'Hall of Fame podium' });
    const hall = within(screen.getByRole('region', { name: 'Hall of Fame' }));
    fireEvent.click(hall.getByRole('button', { name: 'Friends' }));
    expect(screen.getAllByText('Add friends to compare your scores.').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: /Find friends/ })[0]!.getAttribute('href')).toBe(
      '/friends',
    );
  });

  it('shows the Hall of Fame for this season and loads all time on demand', async () => {
    renderRankings();
    const panel = await screen.findByRole('region', { name: 'Hall of Fame' });
    expect(await within(panel).findByText('Ada')).toBeTruthy();
    expect(mocks.getHallOfFame).toHaveBeenCalledWith('season');
    const seasonButton = within(panel).getByRole('button', { name: 'This month' });
    expect(seasonButton.getAttribute('aria-pressed')).toBe('true');
    expect(panel.textContent).toContain('Resets in');

    fireEvent.click(within(panel).getByRole('button', { name: 'All time' }));
    expect(mocks.getHallOfFame).toHaveBeenCalledWith('all');
    expect(await screen.findByText('OldTimer')).toBeTruthy();
  });

  it('shows the battle ladder once players have fought each other', async () => {
    renderRankings();
    const board = await screen.findByRole('region', { name: 'Battle ladder' });
    expect(board.textContent).toContain('December 2026');
    expect(board.textContent).toContain('1,104');
    expect(board.textContent).toContain('Me');
    expect(screen.getByRole('region', { name: 'Last season' }).textContent).toContain('Cy');
  });

  it('leaves an empty ladder out', async () => {
    const { ladder: played, friendIds } = ladder();
    mocks.getLadderBoard.mockResolvedValue({
      ladder: { ...played, entries: [], me: null, previous: { label: '', champions: [] } },
      friendIds,
    });
    renderRankings();
    await screen.findByText('Ada');
    await waitFor(() => expect(mocks.getLadderBoard).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Battle ladder' })).toBeNull();
  });

  it('shows an error for a board that fails to load, and keeps the others', async () => {
    mocks.getWeeklyLeaderboard.mockRejectedValue(new Error('Boom'));
    renderRankings();
    expect((await screen.findByRole('alert')).textContent).toContain('Boom');
    expect(await screen.findByRole('list', { name: 'Hall of Fame podium' })).toBeTruthy();
  });

  it('keeps the other boards when the guild board is unavailable', async () => {
    mocks.getWeeklyLeaderboard.mockResolvedValue(weekly({ guilds: null }));
    renderRankings();
    expect(await screen.findByText(/guild board is unavailable/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Hall of Fame' })).toBeTruthy();
  });
});
