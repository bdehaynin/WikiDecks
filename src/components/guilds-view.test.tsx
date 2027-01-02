// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, getGuildMessages, getMyGuild, listGuilds } from '@/lib/api-client';
import { GuildsView } from './guilds-view';

const { notify, session } = vi.hoisted(() => ({
  notify: vi.fn(),
  session: { current: { data: null as unknown, status: 'unauthenticated' } },
}));
vi.mock('next-auth/react', () => ({ useSession: () => session.current }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify }) }));
vi.mock('./first-steps-list', () => ({ FirstSteps: () => <p>First steps</p> }));
vi.mock('./guild-hub-view', () => ({
  GuildHubDashboard: ({ chat }: { chat: React.ReactNode }) => chat,
  GuildInvitations: () => null,
}));
vi.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {
    constructor(readonly status: number) {
      super();
    }
  },
  createGuild: vi.fn(),
  getGuildMessages: vi.fn(),
  getMyGuild: vi.fn(),
  joinGuild: vi.fn(),
  listGuilds: vi.fn(),
  postGuildMessage: vi.fn(),
  errorMessage: vi.fn(),
}));
afterEach(cleanup);

it('preserves an invitation through login and registration', async () => {
  window.history.replaceState(null, '', '/guilds?invite=guild-123&name=Lore');
  render(<GuildsView />);
  await waitFor(() => {
    const login = screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')!;
    const registration = screen
      .getByRole('link', { name: 'Create an account' })
      .getAttribute('href')!;
    expect(new URL(login, 'http://localhost').searchParams.get('callbackUrl')).toBe(
      '/guilds?invite=guild-123&name=Lore',
    );
    expect(new URL(registration, 'http://localhost').searchParams.get('callbackUrl')).toBe(
      '/guilds?invite=guild-123&name=Lore',
    );
  });
});

it('moves a player who was removed from the guild on to the list of guilds', async () => {
  session.current = { data: { user: { id: 'me' } }, status: 'authenticated' };
  vi.mocked(listGuilds).mockResolvedValue({ guilds: [] } as never);
  vi.mocked(getMyGuild)
    .mockResolvedValueOnce({ guild: { id: 'g1', name: 'Lore', roster: [] } } as never)
    .mockResolvedValue({ guild: null } as never);
  vi.mocked(getGuildMessages).mockRejectedValue(new ApiError(403, '', null));
  render(<GuildsView />);
  expect(await screen.findAllByRole('button', { name: /Create a guild/ })).not.toHaveLength(0);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith('You are no longer in this guild.');
});

it('shows a new player their first steps after an invite link, and nobody else', async () => {
  session.current = { data: { user: { id: 'u-new' } }, status: 'authenticated' } as never;
  vi.mocked(listGuilds).mockResolvedValue({ guilds: [] } as never);
  vi.mocked(getMyGuild).mockResolvedValue({ guild: null } as never);
  window.history.replaceState(null, '', '/guilds');
  const { unmount } = render(<GuildsView />);
  await screen.findAllByText('Create a guild');
  expect(screen.queryByText('First steps')).toBeNull();
  unmount();
  window.history.replaceState(null, '', '/guilds?invite=guild-123');
  render(<GuildsView />);
  expect(await screen.findByText('First steps')).toBeTruthy();
  window.history.replaceState(null, '', '/');
});
