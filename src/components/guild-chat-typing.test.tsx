// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getGuildMessages, getMyGuild, listGuilds, postGuildMessage } from '@/lib/api-client';
import { GuildsView } from './guilds-view';

const session = { data: { user: { id: 'me' } }, status: 'authenticated' };
vi.mock('next-auth/react', () => ({ useSession: () => session }));
const toast = { notify: vi.fn() };
vi.mock('./toast-provider', () => ({ useToast: () => toast }));
vi.mock('./guild-hub-view', () => ({
  GuildHubDashboard: ({ chat }: { chat: ReactNode }) => chat,
  GuildInvitations: () => null,
}));
vi.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {},
  createGuild: vi.fn(),
  getGuildMessages: vi.fn(),
  getMyGuild: vi.fn(),
  joinGuild: vi.fn(),
  listGuilds: vi.fn(),
  postGuildMessage: vi.fn(),
  errorMessage: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(getMyGuild).mockResolvedValue({ guild: { id: 'guild', roster: [] } } as never);
  vi.mocked(listGuilds).mockResolvedValue({ guilds: [] } as never);
  vi.mocked(getGuildMessages).mockResolvedValue({ messages: [] } as never);
  vi.mocked(postGuildMessage).mockResolvedValue({
    message: {
      id: 'sent',
      content: 'こんにちは',
      createdAt: '2027-01-01T00:00:00.000Z',
      author: { id: 'me', username: 'Me' },
    },
  });
});
afterEach(cleanup);

it('sends a guild message on Enter, but not on the one that finishes a Japanese word', async () => {
  render(<GuildsView />);
  const field = await screen.findByRole('textbox', { name: 'Message to your guild' });
  fireEvent.change(field, { target: { value: 'こん' } });
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
  await Promise.resolve();
  expect(postGuildMessage).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: 'こんにちは' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(postGuildMessage).toHaveBeenCalledOnce());
  expect(vi.mocked(postGuildMessage).mock.calls[0]).toContain('こんにちは');
});
