// @vitest-environment jsdom
/** Component tests for challenging a player from their profile. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as api from '@/lib/api-client';

import { ProfileActions } from './profile-actions';

const sendFriendRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof api>()),
  sendFriendRequest,
}));

const { battleRequest, push } = vi.hoisted(() => ({ battleRequest: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/wiki-battle-client', () => ({ battleRequest }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function open() {
  render(
    <ProfileActions
      userId="fox"
      username="MarbleFox"
      relationship="friends"
      contact={null}
      onRelationshipChange={vi.fn()}
      onBlockedChange={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Challenge' }));
  return screen.getByRole('dialog', { name: 'Challenge MarbleFox to a battle?' });
}

describe('ProfileActions challenge', () => {
  it('asks in a WikiDecks window, then opens the battle', async () => {
    battleRequest.mockResolvedValue({ id: 'b1' });
    const dialog = open();
    expect(within(dialog).getByText(/one of your daily challenges/)).toBeTruthy();
    expect(battleRequest).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Challenge' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/battle/b1'));
  });

  it('sends nothing when the player changes their mind', () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(battleRequest).not.toHaveBeenCalled();
  });

  it('offers no trade to a friend who cannot be reached (suspended)', () => {
    const actions = (challenge: boolean) => (
      <ProfileActions
        userId="fox"
        username="MarbleFox"
        relationship="friends"
        contact={{ message: challenge, challenge }}
        onRelationshipChange={vi.fn()}
        onBlockedChange={vi.fn()}
      />
    );
    const { rerender } = render(actions(true));
    expect(screen.getByRole('button', { name: 'Propose a trade' })).toBeTruthy();
    rerender(actions(false));
    expect(screen.queryByRole('button', { name: 'Propose a trade' })).toBeNull();
  });
});

describe('ProfileActions from an invite link', () => {
  it('sends the code along, even over a request still waiting, then goes back to normal', async () => {
    sendFriendRequest.mockResolvedValue({ friendshipId: 'f', status: 'PENDING' });
    render(
      <ProfileActions
        userId="fox"
        username="MarbleFox"
        invite="g1-ab12"
        relationship="pending_outgoing"
        contact={null}
        onRelationshipChange={vi.fn()}
        onBlockedChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add friend' }));
    expect(sendFriendRequest).toHaveBeenCalledWith('fox', 'g1-ab12');
    // The link had run out: the request simply waits.
    expect(await screen.findByRole('button', { name: 'Request sent' })).toBeTruthy();
  });
});
