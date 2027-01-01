import { afterEach, describe, expect, it, vi } from 'vitest';

import { POST } from './route';

const post = (body: string, ip: string) =>
  POST(
    new Request('http://localhost/api/page-errors', {
      method: 'POST',
      body,
      headers: { 'x-forwarded-for': ip },
    }),
  );
const error = JSON.stringify({ message: 'TypeError: x', page: '/pack' });

afterEach(() => vi.restoreAllMocks());

describe('POST /api/page-errors', () => {
  it('logs a line, and answers 204 to anything', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await post(error, '1.1.1.1')).status).toBe(204);
    expect(log).toHaveBeenCalledWith(
      '[page] TypeError: x | page /pack | unknown browser on unknown device',
    );
    for (const body of ['', 'null', '{}', '{"message":{}}'])
      expect((await post(body, '1.1.1.1')).status).toBe(204);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('stops listening to one address after twenty, and to everyone after a hundred', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (let i = 0; i < 30; i += 1) await post(error, '2.2.2.2');
    expect(log).toHaveBeenCalledTimes(20);
    for (let i = 0; i < 200; i += 1) await post(error, `3.3.3.${i}`);
    // One line was already written by the test above.
    expect(log).toHaveBeenCalledTimes(99);
  });
});
