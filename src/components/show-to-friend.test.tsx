// @vitest-environment jsdom
/** components/show-to-friend.test.tsx - sending a card to friends from its window. */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ShowToFriend } from './show-to-friend';

const notify = vi.hoisted(() => vi.fn());
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify }) }));
vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  listAllFriends: vi.fn(async () =>
    ['Ada', 'Bo'].map((username) => ({
      friendshipId: `f-${username}`,
      userId: username,
      username,
      avatar: null,
      avatarCard: null,
      lastSeenAt: null,
      online: false,
    })),
  ),
  sendDirectMessage: vi.fn(),
  getMyGuild: vi.fn(async () => ({ guild: null })),
  postGuildMessage: vi.fn(),
}));

import { getMyGuild, postGuildMessage, sendDirectMessage } from '@/lib/api-client';

const CARD = { id: 'cmcard00000000000000001', displayTitle: 'Saturn' };
const send = vi.mocked(sendDirectMessage);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('sends the card to each friend picked, once, and stays open for the next one', async () => {
  send.mockResolvedValue({ message: {} as never });
  const behind = vi.fn();
  render(
    <div onClick={behind}>
      <ShowToFriend card={CARD} />
    </div>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show a friend' }));
  behind.mockClear();
  const ada = await screen.findByRole('button', { name: /Ada/ });
  fireEvent.click(ada);
  expect(send).toHaveBeenCalledWith('Ada', `${window.location.origin}/card/${CARD.id}`);
  await waitFor(() => expect((ada as HTMLButtonElement).disabled).toBe(true));
  expect(ada.textContent).toContain('Sent');
  fireEvent.click(screen.getByRole('button', { name: /Bo/ }));
  expect(send).toHaveBeenCalledTimes(2);

  // Closing it leaves the card window behind it open.
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(behind).not.toHaveBeenCalled();
});

it('lets the player try again when the message did not go', async () => {
  send.mockRejectedValue(new Error('You are sending messages too fast.'));
  render(<ShowToFriend card={CARD} />);
  fireEvent.click(screen.getByRole('button', { name: 'Show a friend' }));
  const ada = await screen.findByRole('button', { name: /Ada/ });
  fireEvent.click(ada);
  await waitFor(() => expect(notify).toHaveBeenCalledWith('You are sending messages too fast.'));
  expect((ada as HTMLButtonElement).disabled).toBe(false);
});

it('sends the lot instead when the card is up for auction', async () => {
  send.mockResolvedValue({ message: {} as never });
  render(<ShowToFriend card={CARD} lotId="cmlot000000000000000001" />);
  fireEvent.click(screen.getByRole('button', { name: 'Show a friend' }));
  fireEvent.click(await screen.findByRole('button', { name: /Ada/ }));
  expect(send).toHaveBeenCalledWith(
    'Ada',
    `Saturn is up for auction ${window.location.origin}/auctions?lot=cmlot000000000000000001`,
  );
});

it('posts the card in the guild chat, unless the player is alone there', async () => {
  const guild = (memberCount: number) =>
    vi.mocked(getMyGuild).mockResolvedValueOnce({
      guild: { id: 'g1', name: 'Night Owls', memberCount } as never,
    });
  guild(1);
  const { unmount } = render(<ShowToFriend card={CARD} />);
  fireEvent.click(screen.getByRole('button', { name: 'Show a friend' }));
  await screen.findByRole('button', { name: /Ada/ });
  expect(screen.queryByText('Night Owls')).toBeNull();
  unmount();

  guild(3);
  render(<ShowToFriend card={CARD} />);
  fireEvent.click(screen.getByRole('button', { name: 'Show a friend' }));
  const row = await screen.findByRole('button', { name: /Night Owls/ });
  fireEvent.click(row);
  expect(postGuildMessage).toHaveBeenCalledWith('g1', `${window.location.origin}/card/${CARD.id}`);
  await waitFor(() => expect((row as HTMLButtonElement).disabled).toBe(true));
  expect(row.textContent).toContain('Sent');
});

it('copies the link of a lot, for a friend who is not on the site', async () => {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  render(<ShowToFriend card={CARD} lotId="cmlot000000000000000001" />);
  fireEvent.click(screen.getByRole('button', { name: 'Show a friend' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Share link' }));
  await waitFor(() => expect(notify).toHaveBeenCalledWith('Link copied.', 'success'));
  expect(writeText).toHaveBeenCalledWith(
    `${window.location.origin}/auctions?lot=cmlot000000000000000001&shared=1`,
  );
  vi.unstubAllGlobals();
});
