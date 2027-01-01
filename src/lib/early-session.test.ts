// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSession } from 'next-auth/react';

import { auctionsPath, FIRST_BOARD_QUERY, listAuctions, request } from './api-client';
import {
  askEarlyAtPlainAddressScript,
  askEarlyScript,
  askWithFrameScript,
  EARLY_SESSION_SCRIPT,
  SESSION_URL,
} from './early-session';
import { GROUPED_READS } from './grouped-requests';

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

  it("gives a page's first request its answer, once and while it is fresh", async () => {
    const url = '/api/catalog/index?q=%22a%22&limit=60';
    let n = 0;
    server.mockImplementation(async (asked: string) => answer({ n: asked === url ? ++n : 0 }));
    run();
    new Function(askEarlyScript(url))();
    expect(await request(url)).toEqual({ n: 1 });
    expect(await request(url)).toEqual({ n: 2 });

    new Function(askEarlyScript(url))();
    const later = Date.now() + 60_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    expect(await request(url)).toEqual({ n: 4 });
    clock.mockRestore();
  });

  it('asks for the lots of the Auction House, but not when the address searches', async () => {
    server.mockImplementation(async () => answer({ auctions: [] }));
    run();
    expect(FIRST_BOARD_QUERY).toEqual({ sort: 'ending', limit: 60 });
    const script = askEarlyAtPlainAddressScript(auctionsPath(FIRST_BOARD_QUERY));
    window.history.replaceState(null, '', '/auctions?q=cat');
    new Function(script)();
    expect(server).toHaveBeenCalledTimes(1);
    window.history.replaceState(null, '', '/auctions');
    new Function(script)();
    expect(server).toHaveBeenCalledTimes(2);
    await listAuctions(FIRST_BOARD_QUERY);
    expect(server).toHaveBeenCalledTimes(2);
  });

  it("brings the frame's small reads along with a page's own", async () => {
    server.mockImplementation(async (asked: string) =>
      answer(asked.startsWith('/api/together') ? { balance: { coins: 7 } } : { trades: [] }),
    );
    run();
    new Function(askWithFrameScript('/api/trades'))();
    expect(server).toHaveBeenCalledTimes(3);
    await request('/api/trades');
    expect(await request(GROUPED_READS.balance)).toEqual({ coins: 7 });
    expect(server).toHaveBeenCalledTimes(3);
  });

  it('cannot be broken out of by an address', () => {
    expect(askEarlyScript('/x?</script>')).not.toContain('</script>');
  });
});
