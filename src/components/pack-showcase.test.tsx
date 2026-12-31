// @vitest-environment jsdom
/**
 * components/pack-showcase.test.tsx
 * ---------------------------------------------------------------------------
 * Which packs the pack page shows: the Standard Booster alone for a new
 * player, and the moment the others join it.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ boosters: vi.fn(), open: vi.fn() }));
const player = vi.hoisted(() => ({ proPackCredits: 0 }));
const session = vi.hoisted(() => ({
  value: { status: 'authenticated', data: { user: { id: 'p1' } } },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next-auth/react', () => ({ useSession: () => session.value }));
vi.mock('./player-provider', () => ({
  usePlayer: () => ({ coins: 500, isPro: false, isLoading: false, refresh: vi.fn(), ...player }),
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./turnstile-widget', () => ({
  TurnstileChallengeProvider: ({ children }: { children: React.ReactNode }) => children,
  useTurnstileChallenge: () => ({ requestTurnstileToken: vi.fn() }),
}));
vi.mock('./pack-opener-3d', () => ({
  loadPackEngine: () => Promise.resolve(),
  PackOpener3D: () => null,
}));
vi.mock('./booster-reveal', () => ({
  BoosterReveal: ({ onDone }: { onDone: () => void }) => (
    <button type="button" onClick={onDone}>
      last card
    </button>
  ),
}));
vi.mock('@/lib/audio', () => ({ warmPackRipSounds: () => undefined }));
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<object>()),
  getBoosters: mock.boosters,
  openStandardBooster: mock.open,
  fetchRotationProgress: () => Promise.resolve({ themes: [] }),
}));

import { keepAnswer } from '@/lib/last-answer';
import { finishPendingPackOpening } from '@/lib/pack-opening-resume';
import { getMonthlyEditions } from '@/lib/packs/monthly';
import { packShop } from '@/lib/packs/shop';
import { CORE_THEMED_PACKS } from '@/lib/packs/themed';
import { PackShowcase } from './pack-carousel';

const stock = (packsToUnlock: number) => ({
  boosters: 9,
  cap: 10,
  refillMinutes: 10,
  nextRefillAt: new Date(Date.now() + 600_000).toISOString(),
  packsToUnlock,
});
const themes = CORE_THEMED_PACKS.slice(0, 3);
const ALL = 1 + 3 + 1 + 1;
const packs = () =>
  screen
    .queryAllByRole('radio', { hidden: true })
    .filter((el) => el.hasAttribute('data-pack-index'));
const show = async () => {
  render(<PackShowcase themes={themes} monthlyEditions={getMonthlyEditions()} />);
  await act(async () => {});
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  player.proPackCredits = 0;
  // Another player's answer empties what the page remembers of this one.
  keepAnswer('boosters', 'someone-else', null);
});
afterEach(cleanup);

describe('PackShowcase for a new player', () => {
  it('shows the Standard Booster alone, without arrows, and says how many are left', async () => {
    mock.boosters.mockResolvedValue(stock(2));
    await show();
    expect(packs()).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /next pack|previous pack/i })).toBeNull();
    expect(screen.getByText('Open 2 more packs to discover themed packs')).toBeTruthy();
  });

  it('stays on the Standard Booster when an arrow key is pressed', async () => {
    mock.boosters.mockResolvedValue(stock(2));
    await show();
    fireEvent.keyDown(packs()[0]!, { key: 'ArrowRight' });
    expect(packs()[0]!.getAttribute('aria-checked')).toBe('true');
  });

  it('never shows the other packs before the first answer', async () => {
    mock.boosters.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(packs()).toHaveLength(1);
    expect(screen.queryByText(/to discover themed packs/)).toBeNull();
  });

  it('brings in the other packs once the cards of the third pack are seen', async () => {
    mock.boosters.mockResolvedValueOnce(stock(1)).mockResolvedValue(stock(0));
    mock.open.mockResolvedValue({
      opening: { seed: 's', cards: [{ id: 'c' }], pack: { id: 'free-booster' } },
      ...stock(0),
    });
    await show();
    expect(screen.getByText('Open 1 more pack to discover themed packs')).toBeTruthy();

    fireEvent.click(packs()[0]!);
    await act(async () => {});
    expect(screen.queryByText('New packs unlocked')).toBeNull();

    fireEvent.click(screen.getByText('last card'));
    await act(async () => {});
    expect(packs()).toHaveLength(ALL);
    expect(screen.getByRole('status').textContent).toBe('New packs unlocked');
    // What keeps the notification offer from opening over it.
    expect(document.querySelector('[data-packs-unlocked]')).not.toBeNull();

    // Moving on ends it, for good.
    fireEvent.click(screen.getByRole('button', { name: /next pack/i }));
    await act(async () => {});
    expect(screen.queryAllByText('New packs unlocked')).toHaveLength(0);
    cleanup();
    keepAnswer('boosters', 'someone-else', null);
    // The real reveal, replaced here, forgets the pack at its last card.
    finishPendingPackOpening('p1', 's');
    await show();
    expect(packs()).toHaveLength(ALL);
    expect(screen.queryAllByText('New packs unlocked')).toHaveLength(0);
  });

  it('shows the PRO pack a recharge came with, and keeps it on show once opened', async () => {
    mock.boosters.mockResolvedValue(stock(3));
    player.proPackCredits = 1;
    const view = render(<PackShowcase themes={themes} monthlyEditions={getMonthlyEditions()} />);
    await act(async () => {});
    expect(packs()).toHaveLength(ALL);

    player.proPackCredits = 0;
    view.rerender(<PackShowcase themes={themes} monthlyEditions={getMonthlyEditions()} />);
    await act(async () => {});
    expect(packs()).toHaveLength(ALL);
  });

  it('still has its moment when the page was reloaded during the third pack', async () => {
    mock.boosters.mockResolvedValue(stock(1));
    await show();
    cleanup();
    keepAnswer('boosters', 'someone-else', null);
    mock.boosters.mockResolvedValue(stock(0));
    await show();
    expect(screen.getByRole('status').textContent).toBe('New packs unlocked');
  });
});

describe('PackShowcase for everyone else', () => {
  it('shows all packs in their order, without any announcement', async () => {
    mock.boosters.mockResolvedValue(stock(0));
    await show();
    expect(packs()).toHaveLength(ALL);
    expect(packs()[0]!.getAttribute('aria-label')).toMatch(/^Standard Booster/);
    expect(packs().at(-1)!.getAttribute('aria-label')).toMatch(/^WikiDecks PRO/);
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('shows all packs when the state cannot be read', async () => {
    mock.boosters.mockRejectedValue(new Error('down'));
    await show();
    expect(packs()).toHaveLength(ALL);
  });
});

describe('a page prepared before the packs changed', () => {
  const names = () => packs().map((pack) => pack.getAttribute('aria-label') ?? '');
  // Monday: a new theme arrives, and the oldest of the three leaves.
  const sunday = packShop(new Date('2027-01-03T23:50:00Z'));
  const monday = packShop(new Date('2027-01-04T00:05:00Z'));
  const gone = sunday.themes.find((old) => !monday.themes.some((pack) => pack.slug === old.slug))!;
  const arrived = monday.themes.find(
    (pack) => !sunday.themes.some((old) => old.slug === pack.slug),
  )!;

  afterEach(() => vi.useRealTimers());

  it('shows the packs of the day once the server has told the time', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-04T00:05:00Z'), toFake: ['Date'] });
    render(<PackShowcase {...sunday} />);
    await act(async () => {});
    expect(names().some((name) => name.includes(arrived.name))).toBe(true);
    expect(names().some((name) => name.includes(gone.name))).toBe(false);
  });

  it('keeps the prepared packs while the day is the same', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-03T23:55:00Z'), toFake: ['Date'] });
    render(<PackShowcase {...sunday} />);
    await act(async () => {});
    expect(names().some((name) => name.includes(gone.name))).toBe(true);
  });
});
