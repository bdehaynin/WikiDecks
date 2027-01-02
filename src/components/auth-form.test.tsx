// @vitest-environment jsdom
/**
 * components/auth-form.test.tsx
 * ---------------------------------------------------------------------------
 * Unit tests for the post-auth redirect guard: only absolute app paths are
 * honoured, everything else falls back to the pack stage.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AuthForm, safeCallbackUrl } from './auth-form';

const signIn = vi.hoisted(() => vi.fn());
vi.mock('next-auth/react', () => ({ signIn, getProviders: async () => ({ google: {} }) }));
const address = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => address.params,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

afterEach(() => {
  address.params = new URLSearchParams();
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
  signIn.mockReset();
});

describe('Continue with Google', () => {
  it('explains instead of leading to an error page inside Instagram and the like', async () => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get');
    agent.mockReturnValue('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile Instagram 300.0');
    render(<AuthForm mode="register" />);
    const button = await screen.findByRole('button', { name: 'Continue with Google' });
    fireEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toMatch(/in your browser/);
    expect(signIn).not.toHaveBeenCalled();

    agent.mockReturnValue('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/17.0 Safari/604.1');
    fireEvent.click(button);
    expect(signIn).toHaveBeenCalledWith('google', { callbackUrl: '/pack#from=direct' });
  });
});

describe('cards waiting from a first pack', () => {
  it('says what the account keeps, and lands on those cards', async () => {
    render(<AuthForm mode="register" guestCards={5} />);
    expect(screen.getByText(/your 5 cards go to this account, and 9 more packs/i)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(signIn).toHaveBeenCalledWith('google', { callbackUrl: '/collection#from=direct' });
  });

  it('goes on to the friend who invited them', async () => {
    address.params = new URLSearchParams({ callbackUrl: '/guilds?invite=abc' });
    render(<AuthForm mode="register" guestCards={5} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(signIn).toHaveBeenCalledWith('google', {
      callbackUrl: '/guilds?invite=abc#from=direct',
    });
  });

  it('warns that an existing account does not get them', () => {
    render(<AuthForm mode="login" guestCards={5} />);
    expect(screen.getByText(/new account only/i)).toBeTruthy();
  });
});

it('says who invited them', () => {
  address.params = new URLSearchParams({ callbackUrl: '/profile?userId=u1&invite=code' });
  render(<AuthForm mode="register" inviter="Ada" />);
  expect(screen.getByText(/^Ada invited you to WikiDecks, the card game/)).toBeTruthy();
});

it('makes a new account from a friend’s own link their friend, before the game opens', async () => {
  const code = '/profile?userId=u1&invite=code';
  address.params = new URLSearchParams({ callbackUrl: code });
  const asked: [string, unknown][] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') asked.push([url, JSON.parse(String(init.body))]);
      return Response.json({ available: true });
    }),
  );
  signIn.mockResolvedValue({ ok: true });
  render(<AuthForm mode="register" inviter="Ada" />);
  expect(screen.getByText(/Start with 10 packs and Ada as a friend\.$/)).toBeTruthy();
  const typed = { Email: 'bo@example.com', Username: 'bo_plays', Password: 'a-long-password' };
  for (const [label, value] of Object.entries(typed))
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  await vi.waitFor(() =>
    expect(asked.at(-1)).toEqual(['/api/friends/request', { userId: 'u1', invite: 'code' }]),
  );
  expect(asked[0]![0]).toBe('/api/auth/register');
  vi.unstubAllGlobals();
});

describe('a mistyped email', () => {
  it('offers the likely address once the field is left, and takes it in one tap', () => {
    render(<AuthForm mode="register" />);
    const email = screen.getByLabelText<HTMLInputElement>('Email');
    fireEvent.change(email, { target: { value: 'ada@gmial.com' } });
    expect(screen.queryByText(/did you mean/i)).toBeNull();
    fireEvent.blur(email);
    fireEvent.click(screen.getByRole('button', { name: 'Did you mean ada@gmail.com?' }));
    expect(email.value).toBe('ada@gmail.com');
    fireEvent.blur(email);
    expect(screen.queryByText(/did you mean/i)).toBeNull();
  });

  it('says nothing on the sign-in form', () => {
    render(<AuthForm mode="login" />);
    const email = screen.getByLabelText('Email');
    fireEvent.change(email, { target: { value: 'ada@gmial.com' } });
    fireEvent.blur(email);
    expect(screen.queryByText(/did you mean/i)).toBeNull();
  });
});

describe('an account request that got no answer', () => {
  function submit() {
    fireEvent.submit(screen.getByLabelText(/password/i).closest('form')!);
  }
  function fill() {
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'ada' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'long-enough' } });
  }

  it('signs in on the next try when the account was created after all', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('cut'));
    render(<AuthForm mode="register" guestCards={5} />);
    fill();
    const reminders = screen.getByRole<HTMLInputElement>('checkbox', { name: /email me/i });
    expect(reminders.checked).toBe(false);
    fireEvent.click(reminders);
    submit();
    expect((await screen.findByRole('alert')).textContent).toMatch(/try again/);
    expect(JSON.parse(String(send.mock.calls[0]![1]!.body))).toMatchObject({
      packReminders: true,
    });
    expect(signIn).not.toHaveBeenCalled();

    signIn.mockResolvedValue({ error: undefined });
    submit();
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('asks for the account again when there is none', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('cut'));
    render(<AuthForm mode="register" />);
    fill();
    submit();
    await screen.findByRole('alert');

    signIn.mockResolvedValueOnce({ error: 'CredentialsSignin' }).mockResolvedValue({});
    send.mockResolvedValueOnce(Response.json({ user: {} }, { status: 201 }));
    submit();
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('still says when an email belongs to someone else', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json(
        { error: 'An account with that email already exists.', field: 'email' },
        { status: 409 },
      ),
    );
    render(<AuthForm mode="register" />);
    fill();
    submit();
    expect((await screen.findByRole('alert')).textContent).toMatch(/already exists/);
    submit();
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
    expect(signIn).not.toHaveBeenCalled();
  });
});

describe('an email that already has an account', () => {
  it('leads to signing in with it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json(
        { error: 'An account with that email already exists.', field: 'email' },
        { status: 409 },
      ),
    );
    const change = vi.fn();
    render(<AuthForm mode="register" onModeChange={change} />);
    const email = screen.getByLabelText('Email');
    fireEvent.change(email, { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'ada' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'long-enough' } });
    fireEvent.submit(email.closest('form')!);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with this email' }));
    expect(change).toHaveBeenCalledWith('login');
    expect(document.activeElement).toBe(email);
  });
});

describe('the username while it is typed', () => {
  const states: Record<string, string> = { ada: 'taken', ada2: 'available' };
  async function type(value: string) {
    fireEvent.change(screen.getByLabelText(/username/i), { target: { value } });
    await act(() => vi.advanceTimersByTimeAsync(500));
  }

  it('says a name is taken before the form is sent, and when one is free', async () => {
    vi.useFakeTimers();
    const send = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (url) =>
        Response.json({ state: states[String(url).split('u=')[1] ?? ''] }),
      );
    render(<AuthForm mode="register" />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'long-enough' } });
    await type('ada');
    expect(screen.getByRole('alert').textContent).toBe('That username is already taken.');

    // Nothing is sent, so the security check is not spent.
    const username = screen.getByLabelText(/username/i);
    fireEvent.submit(username.closest('form')!);
    expect(document.activeElement).toBe(username);
    expect(send).toHaveBeenCalledTimes(1);

    await type('ada2');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('This username is free.')).toBeTruthy();
  });

  it('stays quiet for a name still too short, and when nobody answers', async () => {
    vi.useFakeTimers();
    const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('cut'));
    render(<AuthForm mode="register" />);
    await type('ad');
    expect(send).not.toHaveBeenCalled();
    await type('ada');
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/3-24 characters/)).toBeTruthy();
  });
});

it('says at sign-in that a username is not the email', () => {
  signIn.mockClear();
  render(<AuthForm mode="login" />);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada' } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'long-enough' } });
  fireEvent.submit(screen.getByLabelText(/password/i).closest('form')!);
  expect(screen.getByText('Sign in with your email, not your username.')).toBeTruthy();
  expect(signIn).not.toHaveBeenCalled();
});

describe('a suspended account', () => {
  it('reads why and until when after the right password, and how to answer', async () => {
    signIn.mockResolvedValue({ error: `SUSPENDED.cheating.${Date.UTC(2027, 0, 5, 12)}` });
    render(<AuthForm mode="login" />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'long-enough' } });
    fireEvent.submit(screen.getByLabelText(/password/i).closest('form')!);
    const said = (await screen.findByRole('alert')).textContent;
    expect(said).toContain('suspended until January 5, 2027');
    expect(said).toContain('for cheating');
    expect(said).toContain('wikidecks.support@gmail.com');
  });
});

describe('safeCallbackUrl', () => {
  it('honours absolute app paths', () => {
    expect(safeCallbackUrl('/pack')).toBe('/pack');
    expect(safeCallbackUrl('/collection/sets')).toBe('/collection/sets');
    expect(safeCallbackUrl('/trades?tab=incoming')).toBe('/trades?tab=incoming');
  });

  it('falls back for blank, remote and protocol-relative targets', () => {
    expect(safeCallbackUrl(null)).toBe('/pack');
    expect(safeCallbackUrl(undefined)).toBe('/pack');
    expect(safeCallbackUrl('')).toBe('/pack');
    expect(safeCallbackUrl('https://evil.example/phish')).toBe('/pack');
    expect(safeCallbackUrl('http://evil.example/')).toBe('/pack');
    expect(safeCallbackUrl('/\\evil.example')).toBe('/pack');
    expect(safeCallbackUrl('/\\/evil.example')).toBe('/pack');
    expect(safeCallbackUrl('/\tevil')).toBe('/pack');
    expect(safeCallbackUrl('//evil.example/')).toBe('/pack');
    expect(safeCallbackUrl('javascript:alert(1)')).toBe('/pack');
  });
});
