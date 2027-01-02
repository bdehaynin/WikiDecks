// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuildHubDashboard, GuildInvitations } from './guild-hub-view';
import {
  getGuild,
  getGuildHome,
  giftWishlistCard,
  manageGuild,
  joinGuild,
  getCatalogue,
  leaveGuild,
  setGuildWishlist,
} from '@/lib/api-client';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'self' } } }) }));
vi.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {
    status = 0;
  },
  getGuildHome: vi.fn(),
  getGuild: vi.fn(async (id: string) => ({ guild: { id, name: 'Linked Guild' } })),
  manageGuild: vi.fn(async () => ({ ok: true })),
  giftWishlistCard: vi.fn(async () => ({})),
  joinGuild: vi.fn(async () => ({})),
  getCatalogue: vi.fn(async () => ({ cards: [] })),
  toDisplayCard: (card: Record<string, unknown>) => ({
    ...card,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  }),
  setGuildWishlist: vi.fn(),
  leaveGuild: vi.fn(),
  errorMessage: (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback),
}));
vi.mock('./wiki-card', () => ({
  WikiCard: ({
    card,
    onSelect,
    selectLabel,
  }: {
    card: { displayTitle: string };
    onSelect: () => void;
    selectLabel?: string;
  }) => (
    <button type="button" aria-label={selectLabel} onClick={onSelect}>
      {card.displayTitle}
    </button>
  ),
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
        battlePoints: 500,
        auctions: 0,
        influence: 0,
        gifts: 0,
        score: 500,
        playerCount: 3,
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
        rarity: 'RARE',
        picture: {
          cardId: 'card',
          displayTitle: 'Earth',
          imageUrl: 'https://upload.wikimedia.org/earth.jpg',
          isSensitive: false,
          snippet: 'Third planet from the Sun',
          categories: [],
          focalX: 50,
          focalY: 30,
        },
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
  it('clears a temporary guild loading error after reconnecting', async () => {
    vi.mocked(getGuildHome)
      .mockRejectedValueOnce(new Error('Temporary connection failure'))
      .mockResolvedValue(home as never);
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    await screen.findByText('Temporary connection failure');
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(screen.queryByText('Temporary connection failure')).toBeNull());
    expect(screen.getByRole('button', { name: 'Gift this card' })).toBeTruthy();
  });

  it('says an invite link is dead, and keeps saying it once the invitations are read', async () => {
    window.history.replaceState(null, '', '/guilds?invite=gone');
    vi.mocked(getGuild).mockRejectedValueOnce(new Error('Guild not found.'));
    let read: (value: never) => void = () => undefined;
    vi.mocked(getGuildHome).mockReturnValueOnce(new Promise((resolve) => (read = resolve)));
    render(<GuildInvitations onChanged={vi.fn()} />);
    await screen.findByText(/That invite link didn’t open/);
    await act(async () => read({ home: null, invitations: [] } as never));
    expect(screen.getByText(/That invite link didn’t open/)).toBeTruthy();
    window.history.replaceState(null, '', '/guilds');
  });

  it('keeps a refused change on screen when the page reloads itself', async () => {
    vi.mocked(getGuildHome).mockResolvedValue(home as never);
    vi.mocked(manageGuild).mockRejectedValueOnce(new Error('That name is taken.'));
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    await screen.findByRole('button', { name: 'Gift this card' });
    fireEvent.click(screen.getByRole('button', { name: 'Guild menu' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Edit guild/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await screen.findAllByText('That name is taken.');
    const reads = vi.mocked(getGuildHome).mock.calls.length;
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(vi.mocked(getGuildHome).mock.calls.length).toBeGreaterThan(reads));
    await act(async () => undefined);
    expect(screen.getAllByText('That name is taken.').length).toBeGreaterThan(0);
  });

  it('shows what members did for the guild in the activity feed', async () => {
    vi.mocked(getGuildHome).mockResolvedValue({
      ...home,
      home: {
        ...home.home,
        activity: [
          {
            id: 'a1',
            kind: 'BATTLE',
            amount: 500,
            createdAt: '2026-10-14T10:00:00Z',
            author: { id: 'friend', username: 'Friend', isBot: false },
          },
          {
            id: 'c1',
            kind: 'CHEST',
            amount: 50,
            chest: 'Silver chest',
            createdAt: '2026-10-14T09:00:00Z',
            author: { id: 'friend', username: 'Friend', isBot: false },
          },
        ],
      },
    } as never);
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    expect(await screen.findByText(/won a battle/)).toBeTruthy();
    expect(screen.getByText('+500 pts')).toBeTruthy();
    expect(screen.getByText(/opened the Silver chest/)).toBeTruthy();
    expect(screen.getByText('+50 WikiCoins')).toBeTruthy();
  });

  it('gives the spare to the selected wishlist request and refreshes', async () => {
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={<p>Chat composer</p>} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gift this card' }));
    expect(giftWishlistCard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Gift' }));
    await waitFor(() => expect(giftWishlistCard).toHaveBeenCalledWith('spare', 'want-friend'));
    expect(getGuildHome).toHaveBeenCalledTimes(2);
  });

  it('supports tab deep links and requires transfer before a leader can leave', async () => {
    window.history.replaceState(null, '', '/guilds?tab=members');
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={<p>Chat composer</p>} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Guild menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave guild' }));
    const dialog = screen.getByRole('dialog', { name: 'Leave this guild?' });
    expect(within(dialog).getByText(/Make another player the guild leader/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Leave the guild' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));
    expect(screen.getByRole('link', { name: 'Message' }).getAttribute('href')).toBe(
      '/messages?with=friend',
    );
    const confirm = vi.spyOn(window, 'confirm');
    expect(screen.getByText('2 cards')).toBeTruthy();
    expect(screen.queryByText('Remove member')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Friend' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Transfer leadership' }));
    const transfer = screen.getByRole('dialog', { name: 'Transfer leadership?' });
    expect(within(transfer).getByText(/Friend becomes the leader of Keepers/)).toBeTruthy();
    expect(manageGuild).not.toHaveBeenCalled();
    fireEvent.click(within(transfer).getByRole('button', { name: 'Make leader' }));
    await waitFor(() =>
      expect(manageGuild).toHaveBeenCalledWith({ action: 'transfer', userId: 'friend' }),
    );
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
    expect(screen.getByText('Chat composer')).toBeTruthy();
    expect(window.location.search).toBe('?tab=chat');
  });

  it('explains what leaving means in a site dialog, not a browser prompt, then leaves', async () => {
    const onChanged = vi.fn();
    const confirm = vi.spyOn(window, 'confirm');
    vi.mocked(leaveGuild).mockResolvedValue({} as never);
    render(
      <GuildHubDashboard
        guild={{ ...guild, role: 'MEMBER', leaderId: 'friend' }}
        onChanged={onChanged}
        chat={null}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Guild menu' }));
    expect(screen.queryByRole('menuitem', { name: 'Edit guild' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave guild' }));
    const dialog = screen.getByRole('dialog', { name: 'Leave this guild?' });
    expect(within(dialog).getByText(/lose access to the guild chat/)).toBeTruthy();
    expect(within(dialog).getByText(/you still get this week’s reward/)).toBeTruthy();
    expect(within(dialog).getByText(/keep all your cards and WikiCoins/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stay in the guild' }));
    expect(leaveGuild).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Guild menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave guild' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave the guild' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(leaveGuild).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('warns the last player that leaving deletes the guild', async () => {
    render(
      <GuildHubDashboard
        guild={{ ...guild, memberCount: 1, playerCount: 1 }}
        onChanged={vi.fn()}
        chat={null}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Guild menu' }));
    expect(screen.getByRole('menuitem', { name: 'Edit guild' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave guild' }));
    const dialog = screen.getByRole('dialog', { name: 'Leave this guild?' });
    expect(within(dialog).getByText(/deleted for good/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Leave and delete the guild' })).toBeTruthy();
  });

  it('shows the weekly board and its payout rules', async () => {
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Leaderboard' }));
    expect(await screen.findByText('500')).toBeTruthy();
    expect(screen.getByText(/pay 100, 50 or 25 WikiCoins/)).toBeTruthy();
  });

  it('does not offer current guild members in the friend invite picker', async () => {
    vi.mocked(getGuildHome).mockResolvedValue({
      ...home,
      home: {
        ...home.home,
        friends: [
          { id: 'friend', username: 'Friend', inGuild: true },
          { id: 'other-guild-member', username: 'Other guild member', inGuild: true },
          { id: 'outside-member', username: 'Outside member', inGuild: false },
        ],
      },
    } as never);
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite friends' }));
    expect(await screen.findByText('Outside member')).toBeTruthy();
    expect(within(screen.getByRole('dialog')).queryByText('Friend')).toBeNull();
    expect(within(screen.getByRole('dialog')).queryByText('Other guild member')).toBeNull();
  });

  it('keeps the invite picker open and marks friends already invited', async () => {
    vi.mocked(getGuildHome).mockResolvedValue({
      ...home,
      home: {
        ...home.home,
        friends: [
          { id: 'invited', username: 'Already asked', inGuild: false, invited: true },
          { id: 'outside-member', username: 'Outside member', inGuild: false, invited: false },
        ],
      },
    } as never);
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite friends' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite friends' });
    expect(within(dialog).getByText('Invited')).toBeTruthy();
    expect(within(dialog).getAllByRole('button', { name: 'Invite' })).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Invite' }));
    await waitFor(() =>
      expect(manageGuild).toHaveBeenCalledWith({ action: 'invite', userId: 'outside-member' }),
    );
    expect(screen.getByRole('dialog', { name: 'Invite friends' })).toBeTruthy();
  });

  it('explains when a guild has no inviteable friends', async () => {
    vi.mocked(getGuildHome).mockResolvedValue({
      ...home,
      home: {
        ...home.home,
        friends: [{ id: 'friend', username: 'Friend', inGuild: true }],
      },
    } as never);
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite friends' }));
    expect(await screen.findByText(/All your friends are already in a guild/)).toBeTruthy();
  });

  it('shares a link into the guild, and shows it as a QR code', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite friends' }));
    fireEvent.click(screen.getByRole('button', { name: 'Share invite link' }));
    const link = `${window.location.origin}/guilds?invite=${guild.id}`;
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(link));
    fireEvent.click(screen.getByRole('button', { name: 'Show the QR code' }));
    expect(await screen.findByRole('img', { name: `QR code for ${link}` })).toBeTruthy();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('opens a searchable visual catalog and confirms the selected wishlist card', async () => {
    vi.mocked(getCatalogue).mockResolvedValue({
      cards: [
        {
          id: 'card-earth',
          wikiTitle: 'Earth',
          displayTitle: 'Earth',
          snippet: 'Third planet from the Sun.',
          imageUrl: null,
          rarity: 'RARE',
          rarityLabel: 'Rare',
          raritySlug: 'rare',
          atk: 100,
          def: 200,
          power: 300,
          pageviews: 1000,
          categories: [],
          pageUrl: 'https://en.wikipedia.org/wiki/Earth',
        },
      ],
      totalCount: 1,
      returnedCount: 1,
      countByRarity: { RARE: 1 },
      suggestions: [],
    } as never);
    vi.mocked(setGuildWishlist).mockResolvedValue({} as never);
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Request a card' }));
    expect(await screen.findByRole('dialog', { name: 'Request a card' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Select Earth' })).toBeTruthy();
    expect(getCatalogue).toHaveBeenCalledWith({
      q: '',
      rarity: null,
      sort: 'rarity',
      wishlistOnly: true,
      limit: 30,
      offset: 0,
      suggest: false,
    });
    expect(screen.getByRole('group', { name: 'Card size' })).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter request catalog by rarity' })).getByRole(
        'button',
        { name: 'Rare' },
      ),
    );
    await waitFor(() =>
      expect(getCatalogue).toHaveBeenLastCalledWith({
        q: '',
        rarity: 'RARE',
        sort: 'rarity',
        wishlistOnly: true,
        limit: 30,
        offset: 0,
        suggest: false,
      }),
    );

    const confirm = screen.getByRole('button', { name: 'Confirm request' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Select Earth' }));
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);

    await waitFor(() => expect(setGuildWishlist).toHaveBeenCalledWith('card-earth'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Request a card' })).toBeNull(),
    );
  });

  it('accepts an invitation link and clears it from the URL', async () => {
    window.history.replaceState(null, '', '/guilds?invite=linked&name=Official%20Staff');
    const changed = vi.fn();
    render(<GuildInvitations onChanged={changed} />);
    // The guild's real name, not the one written into the link.
    expect(await screen.findByText('Linked Guild')).toBeTruthy();
    expect(screen.queryByText('Official Staff')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(joinGuild).toHaveBeenCalledWith('linked'));
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(window.location.search).toBe('');
  });

  it('offers the cards on the wishlist first, and the catalog when there are none', async () => {
    const page = (id: string, displayTitle: string) => ({
      cards: [{ id, displayTitle, rarity: 'RARE' }],
      totalCount: 1,
    });
    const answer = (wished: unknown) =>
      vi
        .mocked(getCatalogue)
        .mockImplementation((async (query: { wishlistOnly?: boolean }) =>
          query.wishlistOnly ? wished : page('earth', 'Earth')) as never);
    answer(page('moon', 'Moon'));
    const { unmount } = render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request a card' }));
    expect(await screen.findByRole('button', { name: 'Select Moon' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Select Earth' })).toBeNull();
    unmount();

    answer({ cards: [], totalCount: 0 });
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request a card' }));
    expect(await screen.findByRole('button', { name: 'Select Earth' })).toBeTruthy();
  });

  it('ignores an old page of requests when the rarity filter changes', async () => {
    const page = (id: string, displayTitle: string, totalCount: number) => ({
      cards: [{ id, displayTitle, rarity: 'RARE' }],
      totalCount,
    });
    let finishOldPage!: (value: Awaited<ReturnType<typeof getCatalogue>>) => void;
    vi.mocked(getCatalogue)
      .mockResolvedValueOnce(page('earth', 'Earth', 2) as never)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOldPage = resolve;
          }),
      )
      .mockResolvedValueOnce(page('moon', 'Moon', 1) as never);
    render(<GuildHubDashboard guild={guild} onChanged={vi.fn()} chat={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request a card' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load more cards (1 remaining)' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter request catalog by rarity' })).getByRole(
        'button',
        { name: 'Rare' },
      ),
    );
    await screen.findByRole('button', { name: 'Select Moon' });
    await act(async () => {
      finishOldPage(page('mars', 'Mars', 2) as never);
    });
    expect(screen.getByRole('button', { name: 'Select Moon' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Select Mars' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Load more cards/ })).toBeNull();
  });
});
