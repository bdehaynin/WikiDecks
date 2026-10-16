// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuildHubDashboard, GuildInvitations } from './guild-hub-view';
import {
  getGuildHome,
  getCatalogue,
  giftWishlistCard,
  manageGuild,
  joinGuild,
  setGuildWishlist,
} from '@/lib/api-client';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'self' } } }) }));
vi.mock('@/lib/api-client', () => ({
  getGuildHome: vi.fn(),
  getCatalogue: vi.fn(async () => ({ cards: [], totalCount: 0 })),
  toDisplayCard: vi.fn((card) => ({ ...card, isFavorite: false, acquiredAt: null, degraded: [] })),
  manageGuild: vi.fn(async () => ({ ok: true })),
  giftWishlistCard: vi.fn(async () => ({})),
  joinGuild: vi.fn(async () => ({})),
  setGuildWishlist: vi.fn(),
  leaveGuild: vi.fn(),
  errorMessage: (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback),
}));

const guild = {
  id: 'g',
  name: 'Keepers',
  description: 'Share knowledge',
  iconUrl: null,
  leaderId: 'self',
  role: 'LEADER',
  memberCount: 2,
  cardCount: 5,
  score: 500,
  roster: [
    {
      userId: 'self',
      username: 'Leader',
      role: 'LEADER',
      joinedAt: '2026-10-01',
      cardCount: 3,
      duelsWon: 0,
      score: 500,
    },
    {
      userId: 'friend',
      username: 'Friend',
      role: 'MEMBER',
      joinedAt: '2026-10-02',
      cardCount: 2,
      duelsWon: 0,
      score: 0,
    },
  ],
};
const home = {
  invitations: [],
  board: {
    entries: [
      {
        guildId: 'g',
        name: 'Keepers',
        battles: 1,
        auctions: 0,
        influence: 0,
        gifts: 0,
        score: 500,
      },
    ],
    weekStart: '2026-10-12',
    weekEnd: '2026-10-19',
    refreshedAt: '2026-10-14',
    resetInMs: 1000,
  },
  home: {
    lifetimeInfluence: 0,
    mine: [],
    donors: [],
    friends: [],
    activity: [],
    wishlist: [
      {
        id: 'want-friend',
        userId: 'friend',
        username: 'Friend',
        cardId: 'card',
        title: 'Earth',
        wikiTitle: 'Earth',
        snippet: 'Our home planet.',
        imageUrl: null,
        pageUrl: 'https://en.wikipedia.org/wiki/Earth',
        pageviews: 1234,
        categories: ['Planets'],
        isSensitive: false,
        rarity: 'RARE',
        atk: 100,
        def: 200,
        receivedToday: false,
        copyId: 'spare',
      },
    ],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/guilds');
  vi.mocked(getGuildHome).mockResolvedValue(home as never);
});
afterEach(cleanup);

describe('guild dashboard flows', () => {
  it('selects a catalogue card in a modal and saves only after confirmation', async () => {
    vi.mocked(getCatalogue).mockResolvedValue({
      cards: [
        {
          id: 'earth-card',
          wikiTitle: 'Earth',
          displayTitle: 'Earth',
          snippet: 'Our home planet',
          imageUrl: null,
          pageUrl: 'https://en.wikipedia.org/wiki/Earth',
          rarity: 'RARE',
          rarityLabel: 'Rare',
          raritySlug: 'rare',
          atk: 100,
          def: 200,
          power: 300,
          pageviews: 1234,
          categories: [],
          isSensitive: false,
        },
      ],
      totalCount: 1,
      returnedCount: 1,
      countByRarity: { RARE: 1 },
      suggestions: [],
    } as never);
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Set my request' }));
    const dialog = await screen.findByRole('dialog', { name: 'Choose a card' });
    fireEvent.click(await screen.findByRole('button', { name: 'Select Earth' }));
    expect(setGuildWishlist).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(setGuildWishlist).toHaveBeenCalledWith('earth-card'));
  });

  it('gives the spare to the selected wishlist request and refreshes', async () => {
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={<p>Chat composer</p>} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Give a spare' }));
    await waitFor(() => expect(giftWishlistCard).toHaveBeenCalledWith('spare', 'want-friend'));
    expect(getGuildHome).toHaveBeenCalledTimes(2);
  });

  it('supports tab deep links and requires transfer before a leader can leave', async () => {
    window.history.replaceState(null, '', '/guilds?tab=members');
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={<p>Chat composer</p>} />);
    expect(
      ((await screen.findByRole('button', { name: 'Leave guild' })) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByRole('link', { name: 'Message' }).getAttribute('href')).toBe(
      '/messages?with=friend',
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Transfer leadership' }));
    await waitFor(() =>
      expect(manageGuild).toHaveBeenCalledWith({ action: 'transfer', userId: 'friend' }),
    );
    confirm.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
    expect(screen.getByText('Chat composer')).toBeTruthy();
    expect(window.location.search).toBe('?tab=chat');
  });

  it('shows the weekly board and its payout rules', async () => {
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Leaderboard' }));
    expect(await screen.findByText('500 pts')).toBeTruthy();
    expect(screen.getByText(/100 \/ 50 \/ 25 WikiCoins/)).toBeTruthy();
  });

  it('accepts an invitation link and clears it from the URL', async () => {
    window.history.replaceState(null, '', '/guilds?invite=linked&name=Linked%20Guild');
    const changed = vi.fn();
    render(<GuildInvitations onChanged={changed} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(joinGuild).toHaveBeenCalledWith('linked'));
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(window.location.search).toBe('');
  });
});
