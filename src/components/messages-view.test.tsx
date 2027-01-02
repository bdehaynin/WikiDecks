// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }),
}));
const notify = vi.hoisted(() => vi.fn());
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify }) }));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ refresh: vi.fn() }) }));
vi.mock('./user-avatar', () => ({ UserAvatar: () => null }));
vi.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {},
  errorMessage: (_: unknown, fallback: string) => fallback,
  getPublicProfile: vi.fn(async () => ({ profile: { user: { username: 'Ada' } } })),
  getThread: vi.fn(),
  listThreads: vi.fn(),
  sendDirectMessage: vi.fn(),
}));

vi.mock('next/dynamic', () => ({
  default:
    () =>
    ({
      onSelect,
      receiverUsername,
      onCreated,
      onPick,
    }: {
      onPick?: (friend: { id: string; username: string }) => void;
      onSelect: (card: { id: string }) => void;
      receiverUsername?: string;
      onCreated: (outcome: string) => void;
    }) =>
      onPick ? (
        <button type="button" onClick={() => onPick({ id: 'bo', username: 'Bo' })}>
          Pick Bo
        </button>
      ) : receiverUsername ? (
        <button type="button" onClick={() => onCreated('PENDING')}>
          Send the offer to {receiverUsername}
        </button>
      ) : (
        <button type="button" onClick={() => onSelect({ id: 'cmabcdefghijklmnopqrstuvw' })}>
          Pick the cat
        </button>
      ),
}));

import { getPublicProfile, getThread, listThreads, sendDirectMessage } from '@/lib/api-client';
import { MessagesView } from './messages-view';

const message = (n: number) => ({
  id: `m${n}`,
  content: `Message ${n}`,
  createdAt: new Date(Date.UTC(2026, 11, 1) + n * 60_000).toISOString(),
  senderId: 'ada',
  isMine: false,
});
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => message(from + i));

beforeEach(() => {
  vi.mocked(listThreads).mockResolvedValue({
    threads: [
      { userId: 'ada', username: 'Ada', avatar: null, unread: 0, lastMessage: message(60) },
    ],
  } as never);
  vi.mocked(getThread).mockImplementation(async (_userId, before) => ({
    messages: before ? range(1, 10) : range(11, 60),
    canSend: true,
  }));
});
afterEach(cleanup);

describe('MessagesView', () => {
  it('opens a conversation in place of the list on phones, and goes back', async () => {
    render(<MessagesView initialWith={null} />);
    const list = await screen.findByRole('region', { name: 'Conversations' });
    expect(list.className).not.toContain('max-lg:hidden');
    fireEvent.click(await screen.findByRole('button', { name: /Ada/ }));
    await act(async () => {});
    expect(list.className).toContain('max-lg:hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Back to conversations' }));
    expect(list.className).not.toContain('max-lg:hidden');
  });

  it('starts a message to a friend without a conversation yet', async () => {
    vi.mocked(getPublicProfile).mockResolvedValueOnce({
      profile: { user: { username: 'Bo' } },
    } as never);
    render(<MessagesView initialWith={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New message' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick Bo' }));
    expect(await screen.findByRole('region', { name: 'Conversation with Bo' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pick Bo' })).toBeNull();
  });

  it('starts on the latest conversation on a wide screen', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<MessagesView initialWith={null} />);
    expect(await screen.findByRole('region', { name: 'Conversation with Ada' })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('keeps every message off the screen in streaming mode until one is opened', async () => {
    window.localStorage.setItem('wikidecks:streaming', 'on');
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<MessagesView initialWith={null} />);
    expect(await screen.findByText('Message hidden')).toBeTruthy();
    expect(screen.queryByText(/Message 60/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Conversation with Ada' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Ada/ }));
    expect(await screen.findByText('Message 60')).toBeTruthy();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('loads earlier messages until there are none left', async () => {
    render(<MessagesView initialWith="ada" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Load earlier' }));
    await act(async () => {});
    expect(vi.mocked(getThread)).toHaveBeenLastCalledWith('ada', message(11).createdAt);
    const shown = [...screen.getByRole('log').querySelectorAll('p.break-words')];
    expect(shown.map((p) => p.textContent)).toEqual(range(1, 60).map((m) => m.content));
    expect(screen.queryByRole('button', { name: 'Load earlier' })).toBeNull();
  });

  it('keeps the conversation when the player could not be read just now', async () => {
    vi.mocked(getPublicProfile).mockRejectedValueOnce(new Error('offline'));
    render(<MessagesView initialWith="bob" />);
    const list = await screen.findByRole('region', { name: 'Conversations' });
    await act(async () => {});
    expect(list.className).toContain('max-lg:hidden');
  });

  it('turns a link to a group battle into an invitation to open', async () => {
    vi.mocked(getThread).mockResolvedValue({
      messages: [
        { ...message(61), content: `Join us ${window.location.origin}/battle/group/RHP2PY` },
      ],
      canSend: true,
    } as never);
    render(<MessagesView initialWith="ada" />);
    const tile = await screen.findByRole('link', { name: /Group battle/ });
    expect(tile.getAttribute('href')).toBe('/battle/group/RHP2PY');
    expect(screen.getByText('Join us')).toBeTruthy();
  });

  it('shows a card picked from the collection, and keeps the words being typed', async () => {
    const card = {
      id: 'cmabcdefghijklmnopqrstuvw',
      displayTitle: 'Cat',
      rarity: 'RARE' as const,
      imageUrl: null,
      isSensitive: false,
    };
    const content = `${window.location.origin}/card/${card.id}`;
    vi.mocked(sendDirectMessage).mockResolvedValue({
      message: { ...message(61), content, isMine: true, card },
    });
    render(<MessagesView initialWith="ada" />);
    await act(async () => {});
    const box = screen.getByLabelText('Message text');
    fireEvent.change(box, { target: { value: 'Want it?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show a card' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick the cat' }));
    await act(async () => {});
    expect(vi.mocked(sendDirectMessage).mock.calls).toEqual([['ada', content]]);
    const tile = screen.getByRole('link', { name: /Cat/ });
    expect(tile.getAttribute('href')).toBe(`/catalog?q=Cat&card=${card.id}`);
    expect(screen.queryByText(content)).toBeNull();
    expect((box as HTMLInputElement).value).toBe('Want it?');
  });

  it('offers a trade in a friend’s conversation, and only there', async () => {
    render(<MessagesView initialWith="ada" />);
    await screen.findByText('Message 60');
    expect(screen.queryByRole('button', { name: /Propose a trade/ })).toBeNull();
    cleanup();

    vi.mocked(getThread).mockResolvedValue({ messages: [], canSend: true, canTrade: true });
    render(<MessagesView initialWith="ada" />);
    expect(
      (await screen.findByRole('link', { name: 'Challenge Ada to a battle' })).getAttribute('href'),
    ).toBe('/battle?friend=Ada');
    fireEvent.click(await screen.findByRole('button', { name: 'Propose a trade to Ada' }));
    const offer = await screen.findByRole('button', { name: 'Send the offer to Ada' });
    // Outside the panel, whose blur would hold a fixed window inside it.
    expect(offer.closest('.panel')).toBeNull();
    fireEvent.click(offer);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('Ada'), expect.anything());
    expect(screen.queryByRole('button', { name: 'Send the offer to Ada' })).toBeNull();
  });
});
