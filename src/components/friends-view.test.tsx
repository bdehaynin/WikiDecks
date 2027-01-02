// @vitest-environment jsdom
/**
 * components/friends-view.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for friend → profile navigation.
 *
 * Network boundaries are mocked (session, toasts, api-client, next/link);
 * what this pins is the list contract - roster avatars and usernames link
 * to `/profile?userId=…`, card photos render with their saved focal frame,
 * and the online dot survives the link wrapping.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FriendsView } from './friends-view';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-me', username: 'Me' } }, status: 'authenticated' }),
}));

const mockedNotify = vi.fn();
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mockedNotify }) }));

vi.mock('./trade-with', () => ({
  TradeWith: ({ player }: { player: { username: string } }) => (
    <div role="dialog">Trade window for {player.username}</div>
  ),
}));

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  listFriends: vi.fn(),
  removeFriend: vi.fn(),
  respondFriendRequest: vi.fn(),
  searchPlayers: vi.fn(),
  sendFriendRequest: vi.fn(),
}));

import { listFriends, removeFriend, searchPlayers, sendFriendRequest } from '@/lib/api-client';

const mockedList = vi.mocked(listFriends);
const mockedRemoveFriend = vi.mocked(removeFriend);

const PAL = {
  friendshipId: 'f-1',
  userId: 'u-pal',
  username: 'Pal',
  avatar: null,
  avatarCard: {
    cardId: 'card-1',
    displayTitle: 'Ada Lovelace',
    imageUrl: 'https://example.com/ada.jpg',
    focalX: 32,
    focalY: 50,
  },
  lastSeenAt: new Date().toISOString(),
  online: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  mockedList.mockResolvedValue({ friends: [PAL], incoming: [], outgoing: [] } as never);
});

afterEach(() => {
  cleanup();
});

describe('FriendsView profile links', () => {
  it('links roster avatars and usernames to the public profile', async () => {
    render(<FriendsView />);
    const link = await screen.findByTitle("View Pal's profile");
    expect(link.getAttribute('href')).toBe('/profile?userId=u-pal');
    expect(link.textContent).toContain('Pal');
  });

  it('gives a friend one line, with the battle and message links named', async () => {
    render(<FriendsView />);
    const profileLink = await screen.findByTitle("View Pal's profile");
    const row = profileLink.closest('li');
    // Only their icons show on phones, so each link carries its own name.
    expect(row?.querySelector('a[href="/battle?friend=Pal"]')?.getAttribute('aria-label')).toBe(
      'Battle Pal',
    );
    expect(row?.querySelector('a[href="/messages?with=u-pal"]')?.getAttribute('aria-label')).toBe(
      'Message Pal',
    );
  });

  it('offers to add friends of friends, and says who knows them', async () => {
    const known = ['Ann', 'Ben', 'Cal'].map((username, index, all) => ({
      userId: `u-${username}`,
      username,
      avatar: null,
      avatarCard: null,
      through: ['Pal', 'Quinn', 'Rae'].slice(0, all.length - index),
    }));
    mockedList.mockResolvedValue({ friends: [PAL], incoming: [], outgoing: [], known } as never);
    vi.mocked(sendFriendRequest).mockResolvedValue({ friendshipId: 'f-2', status: 'PENDING' });
    render(<FriendsView />);
    const section = await screen.findByRole('region', { name: 'Friends of your friends' });
    expect(section.textContent).toContain('Friends with Pal and 2 others');
    expect(section.textContent).toContain('Friends with Pal and Quinn');
    expect(section.textContent).toMatch(/Friends with Pal(?!.* and)/);
    fireEvent.click(screen.getByRole('button', { name: 'Add Ben as a friend' }));
    expect(sendFriendRequest).toHaveBeenCalledWith('u-Ben');
  });

  it('opens a trade with the friend on that row', async () => {
    render(<FriendsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Trade with Pal' }));
    expect(screen.getByRole('dialog').textContent).toBe('Trade window for Pal');
  });

  it('renders the card photo with its saved focal frame plus the online dot', async () => {
    render(<FriendsView />);
    const link = await screen.findByTitle("View Pal's profile");
    const photo = link.querySelector('img');
    expect(photo?.getAttribute('src')).toBe('https://example.com/ada.jpg');
    expect(photo?.style.objectPosition).toBe('32% 50%');
    expect(screen.getByLabelText('Online')).toBeTruthy();
  });

  it('links incoming and outgoing requests too', async () => {
    mockedList.mockResolvedValue({
      friends: [],
      incoming: [{ ...PAL, friendshipId: 'f-in', online: false }],
      outgoing: [{ ...PAL, friendshipId: 'f-out', userId: 'u-away', username: 'Away' }],
    } as never);
    render(<FriendsView />);
    expect((await screen.findByTitle("View Pal's profile")).getAttribute('href')).toBe(
      '/profile?userId=u-pal',
    );
    expect((await screen.findByTitle("View Away's profile")).getAttribute('href')).toBe(
      '/profile?userId=u-away',
    );
  });

  it('loads the next roster page and appends friends without replacing the first page', async () => {
    const nextFriend = {
      ...PAL,
      friendshipId: 'f-2',
      userId: 'u-pal-2',
      username: 'Second Pal',
    };
    mockedList
      .mockResolvedValueOnce({
        friends: [PAL],
        incoming: [],
        outgoing: [],
        nextCursors: { friends: 'page-2', incoming: null, outgoing: null },
      })
      .mockResolvedValueOnce({
        friends: [nextFriend],
        incoming: [],
        outgoing: [],
        nextCursors: { friends: null, incoming: null, outgoing: null },
      });

    render(<FriendsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Load more friends' }));

    expect(await screen.findByTitle("View Second Pal's profile")).toBeTruthy();
    expect(screen.getByTitle("View Pal's profile")).toBeTruthy();
    expect(mockedList).toHaveBeenLastCalledWith({ friends: 'page-2' });
  });
});

describe('FriendsView invite button', () => {
  it('copies the invite link on a computer', async () => {
    mockedList.mockResolvedValue({
      inviteCode: 'g1-ab12',
      friends: [PAL],
      incoming: [],
      outgoing: [],
    } as never);
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<FriendsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite a friend' }));
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        'http://localhost:3000/profile?userId=u-me&invite=g1-ab12',
      );
    });
    await vi.waitFor(() => {
      expect(mockedNotify).toHaveBeenCalledWith(
        'Invite link copied. Send it to a friend.',
        'success',
      );
    });
    vi.unstubAllGlobals();
  });

  it('shows the same link as a code for a friend in the same room', async () => {
    mockedList.mockResolvedValue({
      inviteCode: 'g1-ab12',
      friends: [PAL],
      incoming: [],
      outgoing: [],
    } as never);
    render(<FriendsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show my QR code' }));
    const dialog = await screen.findByRole('dialog', { name: 'Scan to add me' });
    const link = 'http://localhost:3000/profile?userId=u-me&invite=g1-ab12';
    expect(dialog.querySelector(`[aria-label="QR code for ${link}"]`)).not.toBeNull();
  });

  it('asks a player without friends to invite one, once, through the share sheet of a phone', async () => {
    mockedList.mockResolvedValue({ friends: [], incoming: [], outgoing: [] } as never);
    const share = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { share });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<FriendsView />);
    await screen.findByText('Cards are better with friends');
    fireEvent.click(screen.getByRole('button', { name: 'Invite a friend' }));
    await vi.waitFor(() => {
      expect(share).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'http://localhost:3000/profile?userId=u-me' }),
      );
    });
    expect(mockedNotify).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('FriendsView outgoing requests', () => {
  it('reports withdrawal instead of unfriending when cancelling a sent request', async () => {
    mockedList.mockResolvedValue({
      friends: [],
      incoming: [],
      outgoing: [{ ...PAL, friendshipId: 'f-out', userId: 'u-away', username: 'Away' }],
    } as never);
    mockedRemoveFriend.mockResolvedValue(undefined as never);

    render(<FriendsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));

    await vi.waitFor(() => {
      expect(mockedRemoveFriend).toHaveBeenCalledWith('f-out', { pendingOnly: true });
      expect(mockedNotify).toHaveBeenCalledWith('Friend request withdrawn.', 'success');
    });
    expect(mockedNotify).not.toHaveBeenCalledWith('Unfriended Away.', 'success');
  });

  it('opens the invite link pasted in the search', async () => {
    render(<FriendsView />);
    await screen.findByLabelText('Unfriend Pal');
    fireEvent.change(screen.getByLabelText('Search players'), {
      target: { value: 'Join me: https://wiki-decks.com/profile?userId=u-2&invite=g1-ab12' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(push).toHaveBeenCalledExactlyOnceWith('/profile?userId=u-2&invite=g1-ab12');
    expect(searchPlayers).not.toHaveBeenCalled();
  });

  it('offers Add Friend again in the search results once the friend is removed', async () => {
    vi.mocked(searchPlayers).mockResolvedValue({
      players: [
        {
          id: 'u-pal',
          username: 'Pal',
          avatar: null,
          avatarCard: null,
          cards: 3,
          relationship: 'friends',
        },
      ],
    } as never);
    mockedRemoveFriend.mockResolvedValue({ removed: true } as never);
    render(<FriendsView />);
    await screen.findByLabelText('Unfriend Pal');
    fireEvent.change(screen.getByLabelText('Search players'), { target: { value: 'pal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText('3 cards');
    expect(screen.queryByRole('button', { name: 'Add Friend' })).toBeNull();

    mockedList.mockResolvedValue({ friends: [], incoming: [], outgoing: [] } as never);
    fireEvent.click(screen.getByLabelText('Unfriend Pal'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    expect(await screen.findByRole('button', { name: 'Add Friend' })).toBeTruthy();
  });
});
