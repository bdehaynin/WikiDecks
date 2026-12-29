/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const sendReport = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', async (original) => ({ ...(await original<object>()), sendReport }));

import { ReportButton } from './report-dialog';
import { ToastProvider } from './toast-provider';

beforeEach(() => {
  sendReport.mockReset().mockResolvedValue({ ok: true });
  render(
    <ToastProvider>
      <ReportButton
        title="Report Ada"
        target={{ context: 'guild_message', messageId: 'm1' }}
        quote="You are bad"
      />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Report Ada' }));
});
afterEach(cleanup);

const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send report' });

it('shows what is reported, waits for a reason, sends it and closes', async () => {
  expect(screen.getByText('You are bad')).toBeTruthy();
  expect(send().disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('Insults or harassment'));
  fireEvent.click(send());
  await screen.findByText(/Report sent/);
  expect(sendReport).toHaveBeenCalledExactlyOnceWith({
    target: { context: 'guild_message', messageId: 'm1' },
    reason: 'insults',
    note: null,
  });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('needs a few words with "Something else"', () => {
  fireEvent.click(screen.getByLabelText('Something else'));
  expect(send().disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('What happened?'), { target: { value: 'Spam' } });
  expect(send().disabled).toBe(false);
});

it('keeps what was written when the report does not go through', async () => {
  sendReport.mockRejectedValue(new Error('offline'));
  fireEvent.click(screen.getByLabelText('Cheating'));
  fireEvent.change(screen.getByLabelText(/Anything to add/), { target: { value: 'A bot' } });
  fireEvent.click(send());
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByDisplayValue('A bot')).toBeTruthy();
});
