// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSession } from 'next-auth/react';

import { EARLY_SESSION_SCRIPT, SESSION_URL } from './early-session';

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('EARLY_SESSION_SCRIPT', () => {
  const original = window.fetch;
  const server = vi.fn();

  beforeEach(() => {
    server.mockReset();
    window.fetch = server as typeof fetch;
  });
  afterEach(() => {
    window.fetch = original;
  });

  const run = () => new Function(EARLY_SESSION_SCRIPT)();

  it('gives its answer to the first request of the sign-in library, once', async () => {
    server.mockImplementation(async () => answer({ user: { username: 'alice' } }));
    run();
    expect(server).toHaveBeenCalledTimes(1);

    // The library builds this address itself: if it changes, the early answer goes unused.
    expect((await getSession({ broadcast: false }))?.user?.username).toBe('alice');
    expect(server).toHaveBeenCalledTimes(1);

    await getSession({ broadcast: false });
    expect(server).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['fails', async () => Promise.reject(new TypeError('offline'))],
    ['answers with an error', async () => answer({}, 500)],
  ])('asks again when the early request %s', async (_, first) => {
    server.mockImplementationOnce(first);
    server.mockImplementation(async () => answer({ user: { username: 'alice' } }));
    run();
    expect((await getSession({ broadcast: false }))?.user?.username).toBe('alice');
    expect(server).toHaveBeenCalledTimes(2);
  });

  it('leaves every other request alone', async () => {
    server.mockImplementation(async () => answer({}));
    run();
    const options = { method: 'POST' };
    await fetch('/api/daily', options);
    expect(server).toHaveBeenLastCalledWith('/api/daily', options);
    await fetch(SESSION_URL);
    expect(server).toHaveBeenCalledTimes(2);
  });
});
