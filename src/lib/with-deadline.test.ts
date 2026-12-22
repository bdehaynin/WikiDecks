import { afterEach, describe, expect, it, vi } from 'vitest';

import { withDeadline } from './with-deadline';

afterEach(() => vi.useRealTimers());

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
