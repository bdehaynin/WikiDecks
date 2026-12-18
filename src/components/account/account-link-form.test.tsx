// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as apiClient from '@/lib/api-client';
import { ApiError, verifyEmail } from '@/lib/api-client';
import { VerifyEmailPanel } from './account-link-form';

const search = vi.hoisted(() => ({ token: 'a'.repeat(43) as string | null }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => ({ get: () => search.token }),
}));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof apiClient>()),
  verifyEmail: vi.fn(),
}));

const mockVerify = vi.mocked(verifyEmail);

beforeEach(() => {
  vi.clearAllMocks();
  search.token = 'a'.repeat(43);
});

afterEach(() => cleanup());

describe('VerifyEmailPanel', () => {
  it('confirms as soon as the page opens, once, with no button to press', async () => {
    mockVerify.mockResolvedValue({ ok: true, email: 'player@example.com' });

    render(
      <StrictMode>
        <VerifyEmailPanel />
      </StrictMode>,
    );

    expect(screen.getByText('Confirming your email…')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(await screen.findByText(/player@example.com is confirmed/)).toBeTruthy();
    expect(mockVerify).toHaveBeenCalledTimes(1);
    expect(mockVerify).toHaveBeenCalledWith('a'.repeat(43));
  });

  it('offers no retry for a dead link', async () => {
    mockVerify.mockRejectedValue(new ApiError(400, 'This confirmation link is invalid.', null));

    render(<VerifyEmailPanel />);

    expect(await screen.findByText('This confirmation link is invalid.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('lets the player retry after a network failure', async () => {
    mockVerify
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({ ok: true, email: 'player@example.com' });

    render(<VerifyEmailPanel />);

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/player@example.com is confirmed/)).toBeTruthy();
    expect(mockVerify).toHaveBeenCalledTimes(2);
  });

  it('does nothing without a token', () => {
    search.token = null;
    render(<VerifyEmailPanel />);
    expect(screen.getByText(/needs the link from your confirmation email/)).toBeTruthy();
    expect(mockVerify).not.toHaveBeenCalled();
  });
});
