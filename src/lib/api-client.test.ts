import { afterEach, describe, expect, it, vi } from 'vitest';

import { answerLost, ApiError, request, withTurnstileStepUp } from './api-client';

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
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('gives up on a read nobody answers, but not on an action', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    );
    const read = request('/api/x').catch((error: unknown) => error);
    const settled = vi.fn();
    void request('/api/x', { method: 'POST' }).then(settled, settled);
    await vi.advanceTimersByTimeAsync(25_000);
    const error = await read;
    expect(error).toMatchObject({ status: 0 });
    expect((error as Error).message).toMatch(/taking too long/);
    expect(settled).not.toHaveBeenCalled();
  });

  it('takes an answer that arrives as the phone wakes up', async () => {
    vi.useFakeTimers();
    let arrive: (_response: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (arrive = resolve))),
    );
    const read = request('/api/x');
    // Asleep: the clock moves on, the timers do not.
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(25_000);
    arrive(new Response('{"ok":true}'));
    await expect(read).resolves.toEqual({ ok: true });
  });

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

  it('says the site is busy when the host answers in its place, and what that leaves unknown', async () => {
    const answer = async (status: number, text: string) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(text, { status })));
      return request('/api/x').catch((error: unknown) => error);
    };
    const busy = await answer(503, 'FUNCTION_THROTTLED');
    expect((busy as Error).message).toMatch(/very busy.*cards and WikiCoins are safe/);
    // It never started, so nothing happened.
    expect(answerLost(busy)).toBe(false);
    // Cut short on the way: it may have been done.
    expect(answerLost(await answer(504, 'FUNCTION_INVOCATION_TIMEOUT'))).toBe(true);
    // The site's own refusal says what happened.
    expect(answerLost(await answer(500, '{"error":"Could not open the pack."}'))).toBe(false);
  });
});
