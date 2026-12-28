// @vitest-environment jsdom
/** Component tests for challenging a player from their profile. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProfileActions } from './profile-actions';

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
});
