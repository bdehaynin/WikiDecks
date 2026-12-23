// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FriendsFeed } from './friends-feed';
import { cheerFriendMoment, getFriendsFeed } from '@/lib/api-client';

vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated' }) }));
vi.mock('@/lib/api-client', () => ({
  getFriendsFeed: vi.fn(),
  cheerFriendMoment: vi.fn(),
  errorMessage: (_e: unknown, fallback: string) => fallback,
}));

const at = new Date().toISOString();
const items = [
  {
    key: 'pull:p1',
    kind: 'pull',
    userId: 'ada',
    username: 'ada',
    mine: false,
    at,
    verb: 'pulled',
    subject: 'Mount Everest',
    rarity: 'LEGENDARY',
    cardId: 'c1',
    cheers: 1,
    cheered: false,
  },
  {
    key: 'achievement:a1',
    kind: 'achievement',
    userId: 'me',
    username: 'me',
    mine: true,
    at,
    verb: 'unlocked',
    subject: 'First steps',
    rarity: null,
    cardId: null,
    cheers: 2,
    cheered: false,
  },
];

afterEach(cleanup);

describe('FriendsFeed', () => {
  it('lists this week’s moments and sends a bravo', async () => {
    vi.mocked(getFriendsFeed).mockResolvedValue({ items } as never);
    vi.mocked(cheerFriendMoment).mockResolvedValue({
      eventKey: 'pull:p1',
      cheers: 2,
      cheered: true,
    });
    render(<FriendsFeed />);
    expect(await screen.findByText('Mount Everest')).toBeTruthy();
    expect(screen.getByText('Legendary')).toBeTruthy();
    expect(screen.getByText('2 bravos')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Say bravo to ada' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'You said bravo to ada' })).toBeTruthy(),
    );
    expect(cheerFriendMoment).toHaveBeenCalledWith('pull:p1');
  });

  it('says what will show up when the week is quiet', async () => {
    vi.mocked(getFriendsFeed).mockResolvedValue({ items: [] });
    render(<FriendsFeed />);
    expect(await screen.findByText(/Nothing yet this week/)).toBeTruthy();
  });
});
