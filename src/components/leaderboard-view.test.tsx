// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LeaderboardResponse } from '@/lib/api-client';
import { formatReset, LeaderboardView } from './leaderboard-view';

const mocks = vi.hoisted(() => ({ getLeaderboard: vi.fn(), userId: 'me' as string | null }));

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: mocks.userId ? { user: { id: mocks.userId } } : null,
    status: mocks.userId ? 'authenticated' : 'unauthenticated',
  }),
}));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('./user-avatar', () => ({ UserAvatar: () => null }));
vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  getLeaderboard: mocks.getLeaderboard,
}));

function weeklyRow(rank: number, username: string, score: number, userId = username) {
  return { rank, userId, username, avatar: null, avatarCard: null, score };
}

function board(overrides: Partial<LeaderboardResponse['weekly']> = {}): LeaderboardResponse {
  return {
    players: [
      {
        userId: 'old',
        username: 'OldTimer',
        avatar: null,
        avatarCard: null,
        cardCount: 900,
        duelsWon: 12,
        score: 99_000,
        achievements: [],
        active: true,
      },
    ],
    guilds: [{ guildId: 'g1', name: 'Keepers', memberCount: 4, cardCount: 80, score: 1500 }],
    weekly: {
      weekStart: '2026-10-12T00:00:00.000Z',
      weekEnd: '2026-10-19T00:00:00.000Z',
      resetInMs: 3 * 86_400_000 + 4 * 3_600_000,
      totalPlayers: 40,
      players: [weeklyRow(1, 'Ada', 2000), weeklyRow(2, 'Bo', 1500)],
      me: null,
      lastWeek: null,
      ...overrides,
    },
    ladder: null,
    contest: null,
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

function contestBoard(): NonNullable<LeaderboardResponse['contest']> {
  return {
    weekKey: '2026-12-14',
    theme: { slug: 'science-technology', name: 'Science & Technology', blurb: '', kind: 'pack' },
    next: { slug: 'wikipedia-trends', name: 'Trends', blurb: '', kind: 'trending' },
    weekEnd: '2026-12-21T00:00:00.000Z',
    endsInMs: 86_400_000,
    totalPlayers: 2,
    trendingCards: null,
    players: [
      { ...weeklyRow(1, 'Ada', 34), cards: 20 },
      { ...weeklyRow(2, 'Bo', 16), cards: 8 },
    ],
    me: null,
    lastWeek: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userId = 'me';
  window.history.replaceState(null, '', '/leaderboard');
});
afterEach(cleanup);

describe('formatReset', () => {
  it('shows days and hours, then hours and minutes, then minutes', () => {
    expect(formatReset(3 * 86_400_000 + 4 * 3_600_000)).toBe('3d 4h');
    expect(formatReset(5 * 3_600_000 + 20 * 60_000)).toBe('5h 20m');
    expect(formatReset(12 * 60_000)).toBe('12m');
  });
});

describe('LeaderboardView', () => {
  it('opens on this week with the reset countdown and the reward rules', async () => {
    mocks.getLeaderboard.mockResolvedValue(board());
    render(<LeaderboardView />);
    const weekly = await screen.findByRole('region', { name: 'Weekly players' });
    expect(weekly.textContent).toContain('Resets in 3d 4h');
    expect(within(weekly).getByText('Ada')).toBeTruthy();
    expect(weekly.textContent).toContain('500 / 300 / 200');
    expect(weekly.textContent).toContain(
      '500 per Wiki Battle won against another player, 100 per quick match won',
    );
    expect(weekly.textContent).not.toContain('duel');
    expect(weekly.textContent).toContain('What you own does not count');
    expect(screen.queryByRole('region', { name: 'Hall of Fame' })).toBeNull();
  });

  it('shows my standing, projected reward, last week and my neighbours below the top', async () => {
    mocks.getLeaderboard.mockResolvedValue(
      board({
        players: [
          weeklyRow(1, 'Ada', 2000),
          weeklyRow(30, 'Cy', 400),
          weeklyRow(31, 'Me', 380, 'me'),
        ],
        me: { rank: 31, score: 380, total: 40, projectedCoins: 50, pointsToNextRank: 21 },
        lastWeek: { weekKey: '2026-10-05', rank: 4, score: 1200, coins: 150 },
      }),
    );
    render(<LeaderboardView />);
    const weekly = await screen.findByRole('region', { name: 'Weekly players' });
    expect(weekly.textContent).toContain('You are #31 of 40 with 380 points, 21 to pass');
    expect(weekly.textContent).toContain('you would earn 50 WikiCoins');
    expect(weekly.textContent).toContain('Last week you finished #4 with 1,200 points');
    expect(weekly.textContent).toContain('earned 150 WikiCoins');
    expect(within(weekly).getByText('You')).toBeTruthy();
    // A gap marker separates the top from the viewer's neighbourhood.
    expect(within(weekly).getAllByText('...').length).toBe(1);
  });

  it('invites a signed-in player with no points to get on the board', async () => {
    mocks.getLeaderboard.mockResolvedValue(board());
    render(<LeaderboardView />);
    const weekly = await screen.findByRole('region', { name: 'Weekly players' });
    expect(weekly.textContent).toContain('No points yet this week');
  });

  it('shows no personal panels when signed out', async () => {
    mocks.userId = null;
    mocks.getLeaderboard.mockResolvedValue(board());
    render(<LeaderboardView />);
    const weekly = await screen.findByRole('region', { name: 'Weekly players' });
    expect(weekly.textContent).not.toContain('You are');
    expect(weekly.textContent).not.toContain('No points yet');
    const banner = screen.getByRole('region', { name: 'Join the rankings' });
    expect(
      within(banner).getByRole('link', { name: 'Sign up to compete' }).getAttribute('href'),
    ).toBe('/register');
  });

  it('switches to the Hall of Fame and explains the all-time score', async () => {
    mocks.getLeaderboard.mockResolvedValue(board());
    render(<LeaderboardView />);
    await screen.findByRole('region', { name: 'Weekly players' });
    fireEvent.click(screen.getByRole('tab', { name: 'Hall of Fame' }));
    const fame = screen.getByRole('region', { name: 'Hall of Fame' });
    expect(within(fame).getByText('OldTimer')).toBeTruthy();
    expect(fame.textContent).toContain('It never resets');
    expect(screen.queryByRole('region', { name: 'Weekly players' })).toBeNull();
  });

  it('keeps the other boards when the weekly board is unavailable', async () => {
    mocks.getLeaderboard.mockResolvedValue({ ...board(), weekly: null });
    render(<LeaderboardView />);
    const weekly = await screen.findByRole('region', { name: 'Weekly players' });
    expect(weekly.textContent).toContain('unavailable');
    expect(screen.getByRole('region', { name: 'Top guilds' })).toBeTruthy();
  });

  it('uses singular labels for a one-member guild with one card', async () => {
    mocks.getLeaderboard.mockResolvedValue({
      ...board(),
      guilds: [{ guildId: 'g1', name: 'Solo', memberCount: 1, cardCount: 1, score: 10 }],
    });
    render(<LeaderboardView />);
    const guilds = await screen.findByRole('region', { name: 'Top guilds' });
    expect(within(guilds).getByText('1 member')).toBeTruthy();
  });

  it('reports a failed load', async () => {
    mocks.getLeaderboard.mockRejectedValue(new Error('Boom'));
    render(<LeaderboardView />);
    expect((await screen.findByRole('alert')).textContent).toBe('Boom');
  });

  it('shows the battle ladder with my standing and last season', async () => {
    mocks.getLeaderboard.mockResolvedValue({
      ...board(),
      ladder: {
        season: '2026-12',
        label: 'December 2026',
        endsAt: new Date(Date.now() + 2 * 86_400_000 + 3_600_000 + 60_000).toISOString(),
        entries: [ladderEntry(1, 'Ada', 1104), ladderEntry(2, 'Bo', 1040)],
        me: { ...ladderEntry(14, 'Me', 960), userId: 'me' },
        myStartRating: null,
        previous: { label: 'November 2026', champions: [{ username: 'Cy', rating: 1300 }] },
      },
    });
    render(<LeaderboardView />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Battle ladder' }));
    const ladder = screen.getByRole('region', { name: 'Wiki Battle ladder' });
    expect(ladder.textContent).toContain('Wiki Battle ladder · December 2026');
    expect(ladder.textContent).toContain('Season ends in 2d 1h');
    expect(within(ladder).getByText('1,104')).toBeTruthy();
    const mine = within(ladder).getByRole('list', { name: 'Your standing' });
    expect(mine.textContent).toContain('Me');
    expect(mine.textContent).toContain('960');
    expect(within(mine).getByLabelText('Rank 14')).toBeTruthy();
    expect(ladder.textContent).toContain('up to 3 times a season');
    const last = screen.getByRole('region', { name: 'Last season' });
    expect(last.textContent).toContain('November 2026 champions');
    expect(last.textContent).toContain('Cy');
  });

  it('tells a new player where they start on the ladder', async () => {
    mocks.getLeaderboard.mockResolvedValue({
      ...board(),
      ladder: {
        season: '2026-12',
        label: 'December 2026',
        endsAt: new Date(Date.now() + 3_600_000).toISOString(),
        entries: [],
        me: null,
        myStartRating: 1100,
        previous: { label: 'November 2026', champions: [] },
      },
    });
    render(<LeaderboardView />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Battle ladder' }));
    const ladder = screen.getByRole('region', { name: 'Wiki Battle ladder' });
    expect(ladder.textContent).toContain('No ranked battles yet this season');
    expect(ladder.textContent).toContain('You start this season at 1,100.');
    expect(screen.getByText('No ranked battles were played last season.')).toBeTruthy();
  });

  it('keeps the other boards when the ladder is unavailable', async () => {
    mocks.getLeaderboard.mockResolvedValue(board());
    render(<LeaderboardView />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Battle ladder' }));
    expect(screen.getByText(/battle ladder is unavailable/)).toBeTruthy();
  });

  it('shows the weekly contest theme, my standing, my projected prize and last week', async () => {
    mocks.getLeaderboard.mockResolvedValue({
      ...board(),
      contest: {
        weekKey: '2026-12-14',
        theme: {
          slug: 'science-technology',
          name: 'Science & Technology',
          blurb: 'Discoveries.',
          kind: 'pack',
        },
        next: {
          slug: 'wikipedia-trends',
          name: "This week's Wikipedia trends",
          blurb: '',
          kind: 'trending',
        },
        weekEnd: '2026-12-21T00:00:00.000Z',
        endsInMs: 2 * 86_400_000,
        totalPlayers: 2,
        trendingCards: null,
        players: [
          { ...weeklyRow(1, 'Ada', 40), cards: 6 },
          { ...weeklyRow(2, 'Me', 12, 'me'), cards: 3 },
        ],
        me: { rank: 2, score: 12, cards: 3, total: 2 },
        lastWeek: {
          weekKey: '2026-12-07',
          themeName: 'Food & Everyday Culture',
          rank: 1,
          score: 30,
          coins: 500,
          prizeCards: [{ id: 'c1', displayTitle: 'Moon', rarity: 'LEGENDARY' }],
        },
      },
    });
    render(<LeaderboardView />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Weekly contest' }));
    const panel = screen.getByRole('region', { name: 'Weekly contest' });
    expect(within(panel).getByRole('heading', { name: 'Science & Technology' })).toBeTruthy();
    expect(panel.textContent).toContain('You are #2 of 2 with 12 points from 3 new cards.');
    expect(panel.textContent).toContain('you would win 300 coins + 5-card pack');
    expect(panel.textContent).toContain('Last week (Food & Everyday Culture) you finished #1');
    expect(within(panel).getByRole('link', { name: 'Moon' }).getAttribute('href')).toBe('/card/c1');
    expect(screen.getByText("This week's Wikipedia trends")).toBeTruthy();
  });

  it('keeps the other boards when the contest is unavailable', async () => {
    mocks.getLeaderboard.mockResolvedValue(board());
    render(<LeaderboardView />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Weekly contest' }));
    expect(screen.getByText(/weekly contest is unavailable/)).toBeTruthy();
  });

  it('opens on the weekly contest when it has players, and keeps the tab in the address', async () => {
    mocks.getLeaderboard.mockResolvedValue({ ...board(), contest: contestBoard() });
    render(<LeaderboardView />);
    expect(await screen.findByRole('region', { name: 'Weekly contest' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Weekly contest' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Hall of Fame' }));
    expect(window.location.hash).toBe('#fame');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(
      'leaderboard-tab-fame',
    );
  });

  it('opens the tab named in the address', async () => {
    window.history.replaceState(null, '', '/leaderboard#fame');
    mocks.getLeaderboard.mockResolvedValue({ ...board(), contest: contestBoard() });
    render(<LeaderboardView />);
    expect(await screen.findByRole('region', { name: 'Hall of Fame' })).toBeTruthy();
  });

  it('moves between tabs with the arrow keys', async () => {
    mocks.getLeaderboard.mockResolvedValue(board());
    render(<LeaderboardView />);
    await screen.findByRole('region', { name: 'Weekly players' });
    const week = screen.getByRole('tab', { name: 'This week' });
    expect(week.getAttribute('tabIndex')).toBe('0');
    expect(screen.getByRole('tab', { name: 'Hall of Fame' }).getAttribute('tabIndex')).toBe('-1');
    fireEvent.keyDown(week, { key: 'ArrowRight' });
    expect(screen.getByRole('region', { name: 'Hall of Fame' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Hall of Fame' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(screen.getByRole('tab', { name: 'Weekly contest' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('links every player name to their profile', async () => {
    mocks.getLeaderboard.mockResolvedValue(board());
    render(<LeaderboardView />);
    const weekly = await screen.findByRole('region', { name: 'Weekly players' });
    expect(within(weekly).getByRole('link', { name: 'Ada' }).getAttribute('href')).toBe(
      '/profile?userId=Ada',
    );
  });

  it('gives a medal only to a podium place that pays, and says when the podium is open', async () => {
    mocks.getLeaderboard.mockResolvedValue(
      board({ players: [weeklyRow(1, 'Ada', 2000), weeklyRow(2, 'Bo', 100)] }),
    );
    render(<LeaderboardView />);
    const weekly = await screen.findByRole('region', { name: 'Weekly players' });
    expect(within(weekly).getByLabelText('Rank 1, gold medal')).toBeTruthy();
    expect(within(weekly).getByLabelText('Rank 2')).toBeTruthy();
    expect(weekly.textContent).toContain(
      'Only 1 player has reached 250 points this week, so a podium spot is still open: 250 points wins at least 300 WikiCoins.',
    );
  });

  it('does not rank a guild with no points this week', async () => {
    mocks.getLeaderboard.mockResolvedValue({
      ...board(),
      guilds: [{ guildId: 'g1', name: 'Quiet', memberCount: 4, cardCount: 10, score: 0 }],
    });
    render(<LeaderboardView />);
    const guilds = await screen.findByRole('region', { name: 'Top guilds' });
    expect(guilds.textContent).toContain('No guild has scored yet this week.');
    expect(within(guilds).queryByText('Quiet')).toBeNull();
  });

  it('keeps long-gone players apart as Legends and hides an empty battle count', async () => {
    mocks.getLeaderboard.mockResolvedValue({
      ...board(),
      players: [
        { ...board().players[0]!, userId: 'gone', username: 'Gone', active: false },
        { ...board().players[0]!, userId: 'here', username: 'Here', duelsWon: 0, score: 500 },
      ],
    });
    render(<LeaderboardView />);
    await screen.findByRole('region', { name: 'Weekly players' });
    fireEvent.click(screen.getByRole('tab', { name: 'Hall of Fame' }));
    const fame = screen.getByRole('region', { name: 'Hall of Fame' });
    expect(within(fame).getByLabelText('Rank 1, gold medal')).toBeTruthy();
    expect(fame.textContent).toContain('Legends (1)');
    expect(fame.textContent).toContain('12 battles won');
    expect(fame.textContent).not.toContain('0 battles');
    expect(fame.textContent).not.toContain('player level');
  });
});
