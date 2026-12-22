// @vitest-environment jsdom
/**
 * components/player-picker-modal.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the trade picker: trades go to friends only, so it
 * lists friends, filters them by name, and points a player with no friends
 * to the Friends page.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PlayerPickerModal } from './player-picker-modal';

const mockedNotify = vi.fn();
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mockedNotify }) }));

vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  listFriends: vi.fn(),
}));

import { listFriends } from '@/lib/api-client';

const mockedFriends = vi.mocked(listFriends);

function friend(id: string, username: string) {
  return {
    friendshipId: `f-${id}`,
    userId: id,
    username,
    avatar: null,
    avatarCard: null,
    lastSeenAt: null,
    online: true,
  };
}

function page(friends: ReturnType<typeof friend>[], next: string | null = null) {
  return {
    friends,
    incoming: [],
    outgoing: [],
    nextCursors: { friends: next, incoming: null, outgoing: null },
  };
}

function renderPicker(onPick = vi.fn()) {
  render(<PlayerPickerModal onClose={() => {}} onPick={onPick} />);
  return onPick;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedFriends.mockResolvedValue(page([friend('u-pal', 'Pal')]));
});

afterEach(() => {
  cleanup();
});

describe('PlayerPickerModal', () => {
  it('lists friends for one-click picks', async () => {
    const onPick = renderPicker();
    fireEvent.click(await screen.findByText('Pal'));
    expect(onPick).toHaveBeenCalledWith({ id: 'u-pal', username: 'Pal' });
  });

  it('offers no search of other players', async () => {
    renderPicker();
    await screen.findByText('Pal');
    expect(screen.queryByLabelText(/search players/i)).toBeNull();
  });

  it('loads every page of friends', async () => {
    mockedFriends
      .mockResolvedValueOnce(page([friend('u-a', 'Alpha')], 'cursor-1'))
      .mockResolvedValueOnce(page([friend('u-b', 'Bravo')]));
    renderPicker();
    expect(await screen.findByText('Bravo')).toBeTruthy();
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(mockedFriends).toHaveBeenLastCalledWith({ friends: 'cursor-1' });
  });

  it('filters a long friend list by name', async () => {
    mockedFriends.mockResolvedValue(
      page(['Ada', 'Bob', 'Cleo', 'Dan', 'Eve', 'Finn'].map((name) => friend(`u-${name}`, name))),
    );
    renderPicker();
    await screen.findByText('Finn');
    fireEvent.change(screen.getByLabelText(/search your friends/i), { target: { value: 'cl' } });
    expect(screen.getByText('Cleo')).toBeTruthy();
    expect(screen.queryByText('Finn')).toBeNull();
  });

  it('offers the search field even with a single friend', async () => {
    renderPicker();
    await screen.findByText('Pal');
    expect(screen.getByLabelText(/search your friends/i)).toBeTruthy();
  });

  it('puts online friends first, then sorts by name', async () => {
    mockedFriends.mockResolvedValue(
      page([
        { ...friend('u-1', 'zoe'), online: false },
        { ...friend('u-2', 'Adam'), online: false },
        friend('u-3', 'Mia'),
      ]),
    );
    renderPicker();
    await screen.findByText('Mia');
    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      expect.stringContaining('Mia'),
      expect.stringContaining('Adam'),
      expect.stringContaining('zoe'),
    ]);
  });

  it('draws a very long list in batches and still finds a friend past the first one', async () => {
    mockedFriends.mockResolvedValue(
      page(
        Array.from({ length: 300 }, (_, i) =>
          friend(`u-${i}`, `player${String(i).padStart(3, '0')}`),
        ),
      ),
    );
    renderPicker();
    await screen.findByText('player000');
    expect(screen.getAllByRole('listitem').length).toBeLessThan(100);
    fireEvent.scroll(screen.getByRole('list'));
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(100);
    fireEvent.change(screen.getByLabelText(/search your friends/i), { target: { value: '299' } });
    expect(screen.getByText('player299')).toBeTruthy();
  });

  it('points a player with no friends to the Friends page', async () => {
    mockedFriends.mockResolvedValue(page([]));
    renderPicker();
    const link = await screen.findByRole('link', { name: /find friends/i });
    expect(link.getAttribute('href')).toBe('/friends');
  });
});
