import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError, request, withTurnstileStepUp } from './api-client';

describe('withTurnstileStepUp', () => {
  it('starts without a token and retries only after an explicit step-up response', async () => {
    const action = vi
      .fn<(_token?: string | null) => Promise<string>>()
      .mockRejectedValueOnce(
        new ApiError(428, 'Complete a security check.', {
          error: 'Complete a security check.',
          code: 'TURNSTILE_REQUIRED',
        }),
      )
      .mockResolvedValueOnce('opened');
    const requestToken = vi.fn().mockResolvedValue('fresh-token');

    await expect(withTurnstileStepUp(action, requestToken)).resolves.toBe('opened');
    expect(action).toHaveBeenNthCalledWith(1);
    expect(action).toHaveBeenNthCalledWith(2, 'fresh-token');
    expect(requestToken).toHaveBeenCalledOnce();
  });

  it('does not challenge or retry for ordinary failures', async () => {
    const action = vi.fn().mockRejectedValue(new ApiError(402, 'Not enough coins.', null));
    const requestToken = vi.fn();

    await expect(withTurnstileStepUp(action, requestToken)).rejects.toThrow('Not enough coins.');
    expect(action).toHaveBeenCalledOnce();
    expect(requestToken).not.toHaveBeenCalled();
  });

  it('sends the player to their collection when the answer was lost on the way', async () => {
    const action = vi.fn().mockRejectedValue(new ApiError(0, 'Could not reach the server.', null));
    await expect(withTurnstileStepUp(action, vi.fn())).rejects.toThrow(/Check your collection/);
    expect(action).toHaveBeenCalledOnce();
  });

  it('sends nothing while the device is offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const action = vi.fn();
    await expect(withTurnstileStepUp(action, vi.fn())).rejects.toThrow(/Could not reach/);
    expect(action).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('request', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the words of the server and never shows a status code or a parser error', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('{"error":"Guild is full."}', { status: 409 }))
        .mockResolvedValueOnce(new Response('<html>oops</html>', { status: 500 }))
        .mockRejectedValueOnce(new TypeError('Failed to fetch')),
    );
    await expect(request('/api/x')).rejects.toThrow('Guild is full.');
    await expect(request('/api/x')).rejects.toThrow('Something went wrong on our side.');
    await expect(request('/api/x')).rejects.toThrow('Could not reach the server.');
  });
});
