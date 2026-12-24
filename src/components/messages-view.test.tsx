// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }),
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./user-avatar', () => ({ UserAvatar: () => null }));
vi.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {},
  errorMessage: (_: unknown, fallback: string) => fallback,
  getPublicProfile: vi.fn(async () => ({ profile: { user: { username: 'Ada' } } })),
  getThread: vi.fn(),
  listThreads: vi.fn(),
  sendDirectMessage: vi.fn(),
}));

import { getPublicProfile, getThread, listThreads } from '@/lib/api-client';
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

  it('starts on the latest conversation on a wide screen', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<MessagesView initialWith={null} />);
    expect(await screen.findByRole('region', { name: 'Conversation with Ada' })).toBeTruthy();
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
});
