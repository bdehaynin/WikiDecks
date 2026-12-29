// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ status: 'unauthenticated' }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: session.status }) }));

const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(null));

/** A fresh page: what it remembers lives in the module. */
async function open(path: string, navigation = 'navigate') {
  vi.resetModules();
  window.history.replaceState(null, '', path);
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
    { type: navigation } as unknown as PerformanceEntry,
  ]);
  const { VisitBeacon } = await import('./visit-beacon');
  return render(<VisitBeacon />);
}

const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)));

beforeEach(() => {
  session.status = 'unauthenticated';
  localStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('VisitBeacon', () => {
  it('counts one visit with its source, and stores nothing on the device', async () => {
    await open('/?ref=rarran');
    await waitFor(() => expect(sent()).toEqual([{ kind: 'visit', source: 'link:rarran' }]));
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
    expect(document.cookie).toBe('');
  });

  it.each(['reload', 'back_forward'])('does not count a %s again', async (type) => {
    await open('/', type);
    expect(sent()).toEqual([]);
  });

  it('does not count players, signed in or known on this browser', async () => {
    session.status = 'authenticated';
    await open('/pack');
    cleanup();
    session.status = 'unauthenticated';
    localStorage.setItem('wikidecks:player', '1');
    await open('/');
    expect(sent()).toEqual([]);
  });

  it('tidies the address after signing up with Google', async () => {
    session.status = 'authenticated';
    await open('/pack?tab=themed#from=reddit');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      '/pack?tab=themed',
    );
  });
});
