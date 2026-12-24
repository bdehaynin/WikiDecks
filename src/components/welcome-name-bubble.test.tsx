// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WelcomeNameBubble } from './welcome-name-bubble';

const mocks = vi.hoisted(() => ({ username: 'Player48213', path: '/pack' }));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u1', username: mocks.username } } }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.path }));

beforeEach(() => {
  window.localStorage.clear();
  mocks.username = 'Player48213';
  mocks.path = '/pack';
});
afterEach(cleanup);

describe('WelcomeNameBubble', () => {
  it('greets the player and links to the username field', () => {
    render(<WelcomeNameBubble />);
    expect(screen.getByText('Player48213')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'settings page' }).getAttribute('href')).toBe(
      '/settings#account-username',
    );
  });

  it('stays closed once closed', () => {
    render(<WelcomeNameBubble />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Player48213')).toBeNull();
    cleanup();
    render(<WelcomeNameBubble />);
    expect(screen.queryByText('Player48213')).toBeNull();
  });

  it('leaves out players who chose their name, and the settings page', () => {
    mocks.username = 'Ada';
    const { container, rerender } = render(<WelcomeNameBubble />);
    expect(container.innerHTML).toBe('');
    mocks.username = 'Player48213';
    mocks.path = '/settings';
    rerender(<WelcomeNameBubble />);
    expect(container.innerHTML).toBe('');
  });
});
