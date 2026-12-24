// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SESSION_REFUSED_EVENT } from '@/lib/session-refused-event';

const auth = vi.hoisted(() => ({ status: 'authenticated', id: 'u1', path: '/trades' }));
vi.mock('next-auth/react', () => ({
  useSession: () => ({
    status: auth.status,
    data: auth.status === 'authenticated' ? { user: { id: auth.id } } : null,
  }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => auth.path }));

import { SessionWatch } from './session-watch';

const reload = vi.fn();
const refuse = () =>
  act(async () => {
    window.dispatchEvent(new Event(SESSION_REFUSED_EVENT));
    window.dispatchEvent(new Event(SESSION_REFUSED_EVENT));
  });

beforeEach(() => {
  Object.assign(auth, { status: 'authenticated', id: 'u1', path: '/trades' });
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

describe('when another tab changes who is signed in', () => {
  const change = async (to: Partial<typeof auth>, answer: () => Response) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer()),
    );
    const view = render(<SessionWatch reload={reload} />);
    Object.assign(auth, to);
    await act(async () => view.rerender(<SessionWatch reload={reload} />));
  };

  it('loads the page again for the new player', async () => {
    await change({ id: 'u2' }, () => Response.json({ user: { id: 'u2' } }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('loads the page again after a sign-out', async () => {
    await change({ status: 'unauthenticated' }, () => Response.json({}));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('stays when only the connection was lost', async () => {
    await change({ status: 'unauthenticated' }, () => new Response('', { status: 500 }));
    expect(reload).not.toHaveBeenCalled();
  });

  it('leaves the reset page, which signs out itself, alone', async () => {
    await change({ status: 'unauthenticated', path: '/reset-password' }, () => Response.json({}));
    expect(reload).not.toHaveBeenCalled();
  });
});
