// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HallOfFameResponse, LadderResponse, WeeklyLeaderboard } from '@/lib/api-client';
import { RankingsView } from './rankings-view';
import { RewardsShell } from './rewards-shell';
import { RewardsWeek } from './rewards-week';

const mocks = vi.hoisted(() => ({
  getWeeklyLeaderboard: vi.fn(),
  getHallOfFame: vi.fn(),
  getLadderBoard: vi.fn(),
  getGuildHome: vi.fn(),
  replace: vi.fn(),
  path: '/rewards',
  userId: 'me' as string | null,
}));

const router = { replace: (href: string) => mocks.replace(href) };

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: mocks.userId ? { user: { id: mocks.userId } } : null,
    status: mocks.userId ? 'authenticated' : 'unauthenticated',
  }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.path,
  useRouter: () => router,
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
  getWeeklyQuests: vi.fn(async () => {
    throw new Error('no quests');
  }),
  getGuildHome: mocks.getGuildHome,
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  getWeeklyLeaderboard: mocks.getWeeklyLeaderboard,
  getHallOfFame: mocks.getHallOfFame,
  getLadderBoard: mocks.getLadderBoard,
}));

function row(rank: number, username: string, score: number, userId = username) {
  return { rank, userId, username, avatar: null, avatarCard: null, score };
}

function weeklyBoard(
  overrides: Partial<NonNullable<WeeklyLeaderboard['weekly']>> = {},
): NonNullable<WeeklyLeaderboard['weekly']> {
  return {
    weekStart: '2026-12-14T00:00:00.000Z',
    weekEnd: '2026-12-21T00:00:00.000Z',
    resetInMs: 3 * 86_400_000 + 4 * 3_600_000,
    totalPlayers: 40,
    players: [row(1, 'Ada', 2000), row(2, 'Bo', 1500)],
    me: null,
    lastWeek: null,
    ...overrides,
  };
}

function contestBoard(
  overrides: Partial<NonNullable<WeeklyLeaderboard['contest']>> = {},
): NonNullable<WeeklyLeaderboard['contest']> {
  return {
    weekKey: '2026-12-14',
    theme: { slug: 'science-technology', name: 'Science & Technology', blurb: '' },
    next: { slug: 'history-society', name: 'History & Society', blurb: '' },
    weekEnd: '2026-12-21T00:00:00.000Z',
    endsInMs: 86_400_000,
    totalPlayers: 2,
    players: [
      { ...row(1, 'Ada', 34), cards: 20 },
      { ...row(2, 'Bo', 16), cards: 8 },
    ],
    me: null,
    lastWeek: null,
    ...overrides,
  };
}

function weekly(overrides: Partial<WeeklyLeaderboard> = {}): WeeklyLeaderboard {
  return {
    weekly: weeklyBoard(),
    contest: contestBoard(),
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
    friendIds: [],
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
  mocks.getGuildHome.mockResolvedValue({ home: null });
  window.history.replaceState(null, '', '/rewards');
});
afterEach(cleanup);

function renderWeek() {
  mocks.path = '/rewards';
  return render(
    <RewardsShell>
      <RewardsWeek />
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
  it('has three tabs and opens on this week, loading only the weekly boards', async () => {
    renderWeek();
    expect(await screen.findByRole('region', { name: 'Your week' })).toBeTruthy();
    const tabs = within(screen.getByRole('navigation', { name: 'Rewards sections' }));
    expect(
      tabs.getAllByRole('link').map((tab) => [tab.textContent, tab.getAttribute('href')]),
    ).toEqual([
      ['This week', '/rewards'],
      ['Achievements', '/rewards/achievements'],
      ['Rankings', '/rewards/rankings'],
    ]);
    expect(tabs.getByRole('link', { current: 'page' }).textContent).toBe('This week');
    expect(screen.getByRole('region', { name: 'Most points this week' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Science & Technology' })).toBeTruthy();
    expect(mocks.getWeeklyLeaderboard).toHaveBeenCalledOnce();
    expect(mocks.getHallOfFame).not.toHaveBeenCalled();
    expect(mocks.getLadderBoard).not.toHaveBeenCalled();
  });

  it('sends the weekly tabs of the old Leaderboard to This week', async () => {
    window.history.replaceState(null, '', '/rewards/rankings#contest');
    renderRankings();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/rewards#contest'));
  });

  it("draws last week's contest prize as real cards, wherever the board is narrowed", async () => {
    const prizeCard = (id: string, displayTitle: string) =>
      ({
        id,
        wikiTitle: displayTitle,
        displayTitle,
        snippet: 'A prize card.',
        imageUrl: null,
        rarity: 'LEGENDARY',
        rarityLabel: 'Legendary',
        raritySlug: 'legendary',
        qScore: null,
        atk: 50,
        def: 40,
        power: 90,
        pageviews: 10,
        categories: [],
        pageUrl: 'https://en.wikipedia.org/wiki/X',
        isFavorite: false,
        acquiredAt: null,
        degraded: [],
        isSensitive: false,
      }) as never;
    mocks.getWeeklyLeaderboard.mockResolvedValue(
      weekly({
        friendIds: ['Bo'],
        contest: contestBoard({
          lastWeek: {
            weekKey: '2026-12-07',
            themeName: 'Royals',
            rank: 1,
            score: 40,
            coins: 500,
            proPack: null,
            prizeCards: [prizeCard('c1', 'Charles III'), prizeCard('c2', 'Sukhoi Su-57')],
          },
        }),
      }),
    );
    renderWeek();
    const prize = await screen.findByRole('status', { name: /Your prize/ });
    expect(prize.textContent).toContain('Your prize: 500 WikiCoins and 2 cards');
    expect(prize.textContent).toContain('already in your collection, nothing to open');
    expect(prize.textContent).not.toMatch(/pack/i);
    expect(
      within(prize).getByRole('link', { name: 'Charles III, Legendary' }).getAttribute('href'),
    ).toBe('/card/c1');
    fireEvent.click(screen.getByRole('button', { name: 'Friends' }));
    expect(screen.getByRole('status', { name: /Your prize/ })).toBeTruthy();
  });

  it('sends the winner to the Packs page while their PRO pack is sealed', async () => {
    mocks.getWeeklyLeaderboard.mockResolvedValue(
      weekly({
        contest: contestBoard({
          lastWeek: {
            weekKey: '2026-12-21',
            themeName: 'Science & Technology',
            rank: 1,
            score: 40,
            coins: 500,
            proPack: { resultId: 'r1', opened: false },
            prizeCards: [],
          },
        }),
      }),
    );
    renderWeek();
    const prize = await screen.findByRole('status', { name: /Your prize/ });
    expect(prize.textContent).toContain('Your prize: 500 WikiCoins and a free PRO pack');
    expect(
      within(prize)
        .getByRole('link', { name: /Open your PRO pack/ })
        .getAttribute('href'),
    ).toBe('/pack#contest-prize');
  });

  it('gives Your week one clear next move', async () => {
    mocks.getWeeklyLeaderboard.mockResolvedValue(
      weekly({ contest: contestBoard({ players: [], totalPlayers: 0 }) }),
    );
    renderWeek();
    const week = await screen.findByRole('region', { name: 'Your week' });
    expect(week.textContent).toContain('Resets in 3d 4h');
    expect(
      within(week)
        .getByRole('link', { name: /Open a pack/ })
        .getAttribute('href'),
    ).toBe('/pack');
  });

  it('shows a 2-1-3 podium with free steps for the places nobody holds', async () => {
    renderWeek();
    const podium = await screen.findByRole('list', { name: 'Battle race podium' });
    const steps = within(podium).getAllByRole('listitem');
    expect(steps.map((step) => step.className.match(/order-\d/)?.[0])).toEqual([
      'order-2',
      'order-1',
      'order-3',
    ]);
    expect(steps[0]!.textContent).toContain('Ada');
    expect(steps[2]!.textContent).toContain('Open place');
    expect(steps[2]!.textContent).not.toContain('This spot is free');
    // Each open place names its own prize, not the prize of the best open place.
    expect(steps[2]!.textContent).toContain('wins 200 WikiCoins');
    expect(within(steps[2]!).getByRole('link', { name: 'Battle' }).getAttribute('href')).toBe(
      '/battle',
    );
  });

  it('keeps my own row in view below the top of the board', async () => {
    mocks.getWeeklyLeaderboard.mockResolvedValue(
      weekly({
        weekly: weeklyBoard({
          players: [
            row(1, 'Ada', 2000),
            row(2, 'Bo', 1500),
            row(3, 'Cy', 1200),
            row(4, 'Di', 900),
            row(9, 'Me', 400, 'me'),
          ],
          me: { rank: 9, score: 400, total: 40, projectedCoins: 0, pointsToNextRank: 500 },
        }),
      }),
    );
    renderWeek();
    const list = await screen.findByRole('list', { name: 'Battle race' });
    const mine = within(list).getByText('Me').closest('li')!;
    expect(mine.className).toContain('sticky');
  });

  it('invites players to a guild when no guild has enough players', async () => {
    mocks.getWeeklyLeaderboard.mockResolvedValue(weekly({ guilds: [] }));
    renderRankings();
    const guilds = await screen.findByRole('region', { name: 'Top guilds this week' });
    expect(guilds.textContent).toContain('Start or join a guild');
    expect(
      within(guilds)
        .getByRole('link', { name: /Browse guilds/ })
        .getAttribute('href'),
    ).toBe('/guilds');
  });

  it('lists guilds with their player count', async () => {
    renderRankings();
    const guilds = await screen.findByRole('list', { name: 'Top guilds' });
    expect(guilds.textContent).toContain('Keepers');
    expect(guilds.textContent).toContain('4 players');
  });

  it('narrows the boards to friends, keeping global ranks', async () => {
    mocks.getWeeklyLeaderboard.mockResolvedValue(weekly({ friendIds: ['Bo'] }));
    renderWeek();
    await screen.findByRole('list', { name: 'Battle race podium' });
    fireEvent.click(screen.getByRole('button', { name: 'Friends' }));
    expect(screen.queryByRole('list', { name: 'Battle race podium' })).toBeNull();
    const race = screen.getByRole('list', { name: 'Battle race' });
    expect(race.textContent).toContain('Bo');
    expect(race.textContent).not.toContain('Ada');
    expect(within(race).getByLabelText(/^Rank 2/)).toBeTruthy();
  });

  it('suggests finding friends when the viewer has none', async () => {
    renderWeek();
    await screen.findByRole('region', { name: 'Your week' });
    fireEvent.click(screen.getByRole('button', { name: 'Friends' }));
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
    const seasonButton = within(panel).getByRole('button', { name: 'This season (December)' });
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

  it('shows an error for a tab that fails to load', async () => {
    mocks.getWeeklyLeaderboard.mockRejectedValue(new Error('Boom'));
    renderWeek();
    expect((await screen.findByRole('alert')).textContent).toContain('Boom');
  });

  it('keeps the other weekly boards when one is unavailable', async () => {
    mocks.getWeeklyLeaderboard.mockResolvedValue(weekly({ contest: null }));
    renderWeek();
    expect(await screen.findByText(/Theme contest is unavailable/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Most points this week' })).toBeTruthy();
  });
});
