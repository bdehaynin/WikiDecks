// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { SESSION_REFUSED_EVENT } from '@/lib/session-refused-event';

const auth = vi.hoisted(() => ({ status: 'authenticated' }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: auth.status }) }));

import { SessionWatch } from './session-watch';

const reload = vi.fn();
const refuse = () =>
  act(async () => {
    window.dispatchEvent(new Event(SESSION_REFUSED_EVENT));
    window.dispatchEvent(new Event(SESSION_REFUSED_EVENT));
  });

beforeEach(() => {
  auth.status = 'authenticated';
  reload.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('loads the page again, once, when the session is over', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({})),
  );
  render(<SessionWatch reload={reload} />);
  await refuse();
  expect(reload).toHaveBeenCalledOnce();
});

it.each([
  ['the session still stands', () => Response.json({ user: { id: 'u1' } })],
  ['the check itself fails', () => new Response('', { status: 500 })],
])('leaves the page alone when %s', async (_name, answer) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => answer()),
  );
  render(<SessionWatch reload={reload} />);
  await refuse();
  expect(reload).not.toHaveBeenCalled();
});

it('ignores refusals for a visitor who is not signed in', async () => {
  auth.status = 'unauthenticated';
  const fetched = vi.fn();
  vi.stubGlobal('fetch', fetched);
  render(<SessionWatch reload={reload} />);
  await refuse();
  expect(fetched).not.toHaveBeenCalled();
});
