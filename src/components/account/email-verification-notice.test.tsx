// @vitest-environment jsdom
/**
 * components/account/email-verification-notice.test.tsx
 * ---------------------------------------------------------------------------
 * Correcting a mistyped address from Settings.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { STREAMING_KEY } from '@/lib/settings';

import { EmailVerificationNotice } from './email-verification-notice';

const answer = vi.fn();
beforeEach(() => vi.stubGlobal('fetch', answer));
afterEach(() => {
  cleanup();
  answer.mockReset();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function fill(email: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Wrong address?' }));
  fireEvent.change(screen.getByLabelText('Your email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Your password'), { target: { value: 'secret-words' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save and send the link' }));
}

it('offers no change once the address is confirmed', () => {
  render(<EmailVerificationNotice verified email="ada@gmail.com" onChanged={vi.fn()} />);
  expect(screen.queryByRole('button')).toBeNull();
});

it('saves the new address and says where the link went', async () => {
  const onChanged = vi.fn();
  answer.mockResolvedValue(Response.json({ ok: true, email: 'ada@gmail.com', sent: true }));
  render(<EmailVerificationNotice verified={false} email="ada@gmial.com" onChanged={onChanged} />);
  fill('ada@gmail.com');
  expect((await screen.findByRole('status')).textContent).toBe(
    'We sent a confirmation link to ada@gmail.com.',
  );
  expect(onChanged).toHaveBeenCalledOnce();
  expect(JSON.parse(answer.mock.calls[0]![1].body as string)).toEqual({
    email: 'ada@gmail.com',
    password: 'secret-words',
  });
});

it('marks the field that was refused and keeps what was typed', async () => {
  answer.mockResolvedValue(
    Response.json({ error: 'That is not your password.', field: 'password' }, { status: 403 }),
  );
  render(<EmailVerificationNotice verified={false} email="ada@gmial.com" onChanged={vi.fn()} />);
  fill('ada@gmail.com');
  expect((await screen.findByRole('alert')).textContent).toBe('That is not your password.');
  expect(screen.getByLabelText('Your password').getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByLabelText<HTMLInputElement>('Your email').value).toBe('ada@gmail.com');
});

it('keeps the address off a stream', async () => {
  localStorage.setItem(STREAMING_KEY, 'on');
  answer.mockResolvedValue(Response.json({ ok: true, email: 'ada@gmail.com', sent: true }));
  render(<EmailVerificationNotice verified={false} email="ada@gmial.com" onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Wrong address?' }));
  expect(screen.getByLabelText<HTMLInputElement>('Your email').value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fill('ada@gmail.com');
  expect((await screen.findByRole('status')).textContent).toBe(
    'We sent a confirmation link to your new address.',
  );
});
