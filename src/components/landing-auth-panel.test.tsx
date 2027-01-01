// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { signIn } from 'next-auth/react';
import { LandingAuthPanel } from './landing-auth-panel';

const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({ push: navigation.push, refresh: navigation.refresh }),
}));
vi.mock('next-auth/react', () => ({ getProviders: vi.fn(async () => null), signIn: vi.fn() }));
vi.mock('./turnstile-widget', () => ({
  isTurnstileConfigured: false,
  TurnstileWidget: () => null,
}));

const originalLocation = window.location;
beforeEach(() => {
  vi.clearAllMocks();
  navigation.params = new URLSearchParams();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, assign: vi.fn() },
  });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
});

it('switches the actual form in place without navigating', () => {
  render(<LandingAuthPanel />);
  expect(screen.getByRole('heading', { name: 'Create your account' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
  expect(screen.queryByLabelText('Username')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
  expect(screen.getByRole('heading', { name: 'Create your account' })).toBeTruthy();
  expect(navigation.push).not.toHaveBeenCalled();
  expect(navigation.refresh).not.toHaveBeenCalled();
});

it('opens the login widget for legacy sign-in redirects and keeps the callback target', () => {
  navigation.params = new URLSearchParams({ auth: 'login', callbackUrl: '/trades' });
  render(<LandingAuthPanel />);
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
  expect(navigation.params.get('callbackUrl')).toBe('/trades');
});

it('signs in with the preserved callback after changing widgets', async () => {
  navigation.params = new URLSearchParams({ callbackUrl: '/trades' });
  vi.mocked(signIn).mockResolvedValue({ error: null, status: 200, ok: true, url: '/trades' });
  render(<LandingAuthPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'player@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'example-password' } });
  fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
  // A full navigation, not router.push: see auth-form.tsx for why a soft
  // transition flashes the authenticated sidebar over the landing page.
  await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith('/trades'));
  expect(navigation.push).not.toHaveBeenCalled();
  expect(signIn).toHaveBeenCalledWith(
    'credentials',
    expect.objectContaining({ callbackUrl: '/trades', redirect: false }),
  );
});

it('draws the form the address asks for at once, and follows the address after', () => {
  const html = renderToString(<LandingAuthPanel address="auth=login" />);
  expect(html).toContain('Sign in');
  expect(html).not.toContain('Username');
  navigation.params = new URLSearchParams({ auth: 'login' });
  const { rerender } = render(<LandingAuthPanel address="auth=login" />);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'player@example.com' } });
  navigation.params = new URLSearchParams({ auth: 'register' });
  rerender(<LandingAuthPanel address="auth=login" />);
  expect(screen.getByRole('heading', { name: 'Create your account' })).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('player@example.com');
});

it('offers a free pack to someone a friend invited, and keeps the invite', () => {
  navigation.params = new URLSearchParams({
    auth: 'register',
    callbackUrl: '/guilds?invite=abc',
  });
  render(<LandingAuthPanel />);
  expect(screen.getByRole('link', { name: 'Open a free pack first' }).getAttribute('href')).toBe(
    '/first-pack?callbackUrl=%2Fguilds%3Finvite%3Dabc',
  );
  // Someone with an account has packs of their own.
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(screen.queryByRole('link', { name: 'Open a free pack first' })).toBeNull();
});
