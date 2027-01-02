// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { PublicInventoryCard } from '@/lib/api-client';
import { FriendsHave } from './friends-have';

const mocks = vi.hoisted(() => ({ notify: vi.fn(), refresh: vi.fn(), outcome: 'ACCEPTED' }));
vi.mock('../toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('../player-provider', () => ({ usePlayer: () => ({ refresh: mocks.refresh }) }));
vi.mock('../user-avatar', () => ({ UserAvatar: () => null }));
vi.mock('../trade-proposal-modal', () => ({
  TradeProposalModal: ({
    receiverUsername,
    wanted,
    onCreated,
  }: {
    receiverUsername: string;
    wanted: PublicInventoryCard;
    onCreated: (outcome: string) => void;
  }) => (
    <button type="button" onClick={() => onCreated(mocks.outcome)}>
      Ask {receiverUsername} for {wanted.userCardId}
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const friend = (name: string) => ({
  userId: name,
  username: name,
  avatar: null,
  avatarCard: null,
  userCardId: `copy-of-${name}`,
  isShiny: false,
});

it('offers the friend picked a trade for their copy, and says when it is taken at once', async () => {
  const onTraded = vi.fn();
  render(
    <FriendsHave
      card={{ id: 'moon', displayTitle: 'Moon' } as never}
      friends={[friend('Mira'), friend('Jon')]}
      onTraded={onTraded}
    />,
  );
  const ask = async (outcome: string) => {
    mocks.outcome = outcome;
    fireEvent.click(screen.getByRole('button', { name: 'Offer Jon a trade for this card' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask Jon for copy-of-Jon' }));
  };
  await ask('PENDING');
  expect(mocks.notify).toHaveBeenCalledTimes(1);
  expect(onTraded).not.toHaveBeenCalled();
  await ask('ACCEPTED');
  expect(onTraded).toHaveBeenCalledTimes(1);
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
});
