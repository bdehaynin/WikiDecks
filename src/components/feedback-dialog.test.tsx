/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const sendFeedback = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', async (original) => ({ ...(await original<object>()), sendFeedback }));

import { FeedbackHost, openFeedback } from './feedback-dialog';
import { ToastProvider } from './toast-provider';

beforeEach(() => {
  sendFeedback.mockReset().mockResolvedValue({ ok: true });
  window.history.replaceState(null, '', '/battle?invite=1');
  render(
    <ToastProvider>
      <FeedbackHost />
    </ToastProvider>,
  );
  act(openFeedback);
});
afterEach(cleanup);

const words = () => screen.getByLabelText(/Found a bug/);
const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });

it('sends the words with the page, thanks and closes', async () => {
  expect(send().disabled).toBe(true);
  fireEvent.change(words(), { target: { value: ' The timer froze ' } });
  fireEvent.click(send());
  await screen.findByText('Sent. Thank you!');
  expect(sendFeedback).toHaveBeenCalledExactlyOnceWith('The timer froze', '/battle');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps what was written when it does not go through', async () => {
  sendFeedback.mockRejectedValue(new Error('offline'));
  fireEvent.change(words(), { target: { value: 'The timer froze' } });
  fireEvent.click(send());
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByDisplayValue('The timer froze')).toBeTruthy();
});

it('keeps what was written when the window is closed by mistake, until it is sent', async () => {
  fireEvent.change(words(), { target: { value: 'The timer froze' } });
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  act(openFeedback);
  expect(screen.getByDisplayValue('The timer froze')).toBeTruthy();
  fireEvent.click(send());
  await screen.findByText('Sent. Thank you!');
  act(openFeedback);
  expect((words() as HTMLTextAreaElement).value).toBe('');
});
