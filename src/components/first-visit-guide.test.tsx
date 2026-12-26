// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FirstVisitStrip, stageForView } from './first-visit-guide';
import { buildFirstStepsView, type FirstStepsProgress } from '@/lib/first-steps';
import { firstVisitStorageKey } from '@/lib/first-visit-guide';

const mocks = vi.hoisted(() => ({ notify: vi.fn() }));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: { user: { id: 'u1' } } }),
}));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('@/lib/api-client', () => ({ getFirstSteps: vi.fn() }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));

const now = new Date('2026-12-18T03:00:00Z');
function view(progress: Partial<FirstStepsProgress>, claimed: string[] = []) {
  return buildFirstStepsView({
    progress: {
      open_pack: false,
      favorite_card: false,
      join_guild: false,
      win_battle: false,
      ...progress,
    },
    claimed,
    dismissed: false,
    createdAt: new Date('2026-12-17T00:00:00Z'),
    now,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.guideActive;
});

describe('stageForView', () => {
  it('starts for a new player and leaves experienced newcomers alone', () => {
    expect(stageForView(view({}), {})).toBe('pack');
    expect(stageForView(view({ open_pack: true }), {})).toBe('battle');
    expect(stageForView(view({ open_pack: true }, ['open_pack']), {})).toBeNull();
    expect(stageForView(view({ open_pack: true, join_guild: true }), {})).toBeNull();
  });

  it('skips the battle step while there is no quick match', () => {
    expect(stageForView({ ...view({ open_pack: true }), quickMatch: false }, {})).toBe('market');
  });
});

describe('FirstVisitStrip', () => {
  it('highlights Open on the Packs page', () => {
    render(<FirstVisitStrip userId="u1" stage="pack" page="pack" />);
    expect(screen.getByRole('region', { name: 'Getting started' }).textContent).toContain('1/3');
    expect(document.documentElement.dataset.guideActive).toBe('open-pack');
  });

  it('links to the next page elsewhere', () => {
    render(<FirstVisitStrip userId="u1" stage="battle" page="pack" />);
    const links = screen.getAllByRole('link', { name: /Play a quick match/ });
    expect(links[0]?.getAttribute('href')).toBe('/battle');
  });

  it('remembers a skip on this device', () => {
    render(<FirstVisitStrip userId="u1" stage="battle" page="battle" />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip the guide' }));
    expect(
      JSON.parse(window.localStorage.getItem(firstVisitStorageKey('u1')) ?? '{}'),
    ).toMatchObject({
      done: true,
    });
  });

  it('finishes on the Auction House', () => {
    render(<FirstVisitStrip userId="u1" stage="market" page="auctions" />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Got it' })[0]!);
    expect(mocks.notify).toHaveBeenCalledWith(expect.stringContaining('all set'), 'success');
  });
});
