// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GuildsView } from './guilds-view';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./guild-hub-view', () => ({
  GuildHubDashboard: () => null,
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
