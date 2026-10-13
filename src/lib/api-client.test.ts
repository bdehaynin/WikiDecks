import { describe, expect, it, vi } from 'vitest';

import { ApiError, withTurnstileStepUp } from './api-client';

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
});
