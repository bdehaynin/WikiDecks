import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetWikipediaWaits, waitForWikipedia, withDeadline } from './with-deadline';

afterEach(() => {
  vi.useRealTimers();
  resetWikipediaWaits();
});

describe('withDeadline', () => {
  it('returns the value, or the failure, when it comes in time', async () => {
    await expect(withDeadline(Promise.resolve('value'), 1000, 'fallback')).resolves.toBe('value');
    await expect(withDeadline(Promise.reject(new Error('down')), 1000, null)).rejects.toThrow(
      'down',
    );
  });

  it('returns the fallback once the wait is over', async () => {
    vi.useFakeTimers();
    const result = withDeadline(new Promise<string>(() => {}), 1000, 'fallback');
    await vi.advanceTimersByTimeAsync(1000);
    await expect(result).resolves.toBe('fallback');
  });
});

describe('waitForWikipedia', () => {
  it('stops asking after two waits in a row that ran out, then tries again', async () => {
    vi.useFakeTimers();
    const hangs = vi.fn(() => new Promise<string>(() => {}));
    for (let wait = 0; wait < 2; wait += 1) {
      const result = waitForWikipedia(hangs, 1000, 'fallback');
      await vi.advanceTimersByTimeAsync(1000);
      await expect(result).resolves.toBe('fallback');
    }
    await expect(waitForWikipedia(hangs, 1000, 'fallback')).resolves.toBe('fallback');
    expect(hangs).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    await expect(waitForWikipedia(async () => 'value', 1000, 'fallback')).resolves.toBe('value');
    await expect(waitForWikipedia(async () => 'value', 1000, 'fallback')).resolves.toBe('value');
  });

  it('passes a failure on, which is an answer too', async () => {
    const down = async () => {
      throw new Error('down');
    };
    for (let wait = 0; wait < 3; wait += 1)
      await expect(waitForWikipedia(down, 1000, null)).rejects.toThrow('down');
  });
});
