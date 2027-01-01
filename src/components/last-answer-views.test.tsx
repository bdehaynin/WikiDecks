// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { keepAnswer } from '@/lib/last-answer';

import { TradesView } from './trades-view';
import { WikiBattleHub } from './wiki-battle-hub';

const session = { data: { user: { id: 'u-1', username: 'Ada' } }, status: 'authenticated' };
vi.mock('next-auth/react', () => ({ useSession: () => session }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/trades',
}));

const server = vi.fn();
beforeEach(() => {
  server.mockReset();
  // The server never answers: only what was kept can show.
  server.mockImplementation(() => new Promise(() => undefined));
  vi.stubGlobal('fetch', server);
});
afterEach(cleanup);

const none = { incoming: [], outgoing: [], history: [], historyHasMore: false };

it('starts the trades as last seen, and still asks for them', () => {
  keepAnswer('trades', 'u-1', none);
  render(<TradesView />);
  expect(screen.queryByText('Loading trades')).toBeNull();
  expect(screen.getByText(/no incoming/i)).toBeTruthy();
  expect(server).toHaveBeenCalled();
});

it('never shows what another player saw', () => {
  keepAnswer('trades', 'u-2', none);
  render(<TradesView />);
  expect(screen.getByText('Loading trades')).toBeTruthy();
});

it('starts Battle with its loading screen on a first visit', () => {
  render(<WikiBattleHub />);
  expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
});
