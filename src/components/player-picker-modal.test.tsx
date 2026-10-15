// @vitest-environment jsdom
/**
 * components/player-picker-modal.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the trade picker: friends list on open, live fuzzy
 * search on typing, immediate pick on click (everyone but yourself).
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
  searchPlayers: vi.fn(),
}));

import { listFriends, searchPlayers } from '@/lib/api-client';

const mockedFriends = vi.mocked(listFriends);
const mockedSearch = vi.mocked(searchPlayers);

const FRIEND = {
  friendshipId: 'f-1',
  userId: 'u-pal',
  username: 'Pal',
  avatar: null,
  avatarCard: null,
  lastSeenAt: null,
  online: true,
};

const MATCH = {
  id: 'u-weird',
  username: 'ujujujjspace',
  avatar: null,
  avatarCard: null,
  level: 4,
  cards: 12,
  relationship: 'none' as const,
};

function renderPicker(onPick = vi.fn()) {
  render(<PlayerPickerModal onClose={() => {}} onPick={onPick} />);
  return onPick;
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  mockedFriends.mockResolvedValue({ friends: [FRIEND], incoming: [], outgoing: [] } as never);
  mockedSearch.mockResolvedValue({ players: [] });
});

afterEach(() => {
  cleanup();
});

describe('PlayerPickerModal', () => {
  it('lists friends by default for one-click picks', async () => {
    const onPick = renderPicker();
    expect(await screen.findByText('Pal')).toBeTruthy();
    expect(mockedSearch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Pal'));
    expect(onPick).toHaveBeenCalledWith({ id: 'u-pal', username: 'Pal' });
  });

  it('finds partial usernames while typing', async () => {
    mockedSearch.mockResolvedValue({ players: [MATCH] });
    renderPicker();
    fireEvent.change(screen.getByLabelText(/search players/i), { target: { value: 'uj' } });
    expect(await screen.findByText('ujujujjspace')).toBeTruthy();
    expect(mockedSearch).toHaveBeenCalledWith('uj');
  });

  it('waits for two characters before searching', async () => {
    renderPicker();
    await screen.findByText('Pal');
    fireEvent.change(screen.getByLabelText(/search players/i), { target: { value: 'u' } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(mockedSearch).not.toHaveBeenCalled();
  });

  it('refuses yourself with feedback instead of picking', async () => {
    mockedSearch.mockResolvedValue({
      players: [{ ...MATCH, id: 'u-me', username: 'Me', relationship: 'self' as const }],
    });
    const onPick = renderPicker();
    fireEvent.change(screen.getByLabelText(/search players/i), { target: { value: 'me' } });
    fireEvent.click(await screen.findByText('Me'));
    expect(onPick).not.toHaveBeenCalled();
    expect(mockedNotify).toHaveBeenCalledWith('You cannot trade with yourself.');
  });
});
