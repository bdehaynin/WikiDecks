// @vitest-environment jsdom
/**
 * components/standard-boosters-panel.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the minimalist stockpile stage: a clean vertical
 * stack (action button, compact counter box), a countdown that ticks every
 * second from the server stamp, and a boundary cross that re-reads the
 * stockpile (the server accrues and resets - the client never invents
 * packs).
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StandardBoostersPanel } from './standard-boosters-panel';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('./player-provider', () => ({
  usePlayer: () => ({ refresh: vi.fn() }),
}));

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));

vi.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  getBoosters: vi.fn(),
  openStandardBooster: vi.fn(),
  startCheckout: vi.fn(),
}));

import { ApiError, getBoosters, startCheckout } from '@/lib/api-client';

const mockedBoosters = vi.mocked(getBoosters);
const mockedCheckout = vi.mocked(startCheckout);

const T0 = new Date('2026-01-01T00:00:00.000Z').getTime();

function stock(boosters: number, nextRefillInMs: number, refillMinutes = 10) {
  return {
    boosters,
    cap: 10,
    refillMinutes,
    nextRefillAt: new Date(T0 + nextRefillInMs).toISOString(),
  };
}

/** The counter digits render across split spans, so read the whole stage. */
function stageText(): string {
  return screen.getByRole('region', { name: /standard booster/i }).textContent ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('StandardBoostersPanel countdown', () => {
  it('ticks down every second from the server stamp', async () => {
    mockedBoosters.mockResolvedValue(stock(9, 65_000));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(stageText()).toMatch(/9\s*\/\s*10/);
    expect(screen.getByText(/next in/i)).toBeTruthy();
    expect(screen.getByText('1:05')).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText('1:01')).toBeTruthy();
  });

  it('re-reads the stockpile when the refill boundary passes', async () => {
    mockedBoosters.mockResolvedValueOnce(stock(9, 2000)).mockResolvedValue(stock(10, 600_000));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(stageText()).toMatch(/9\s*\/\s*10/);

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(stageText()).toMatch(/10\s*\/\s*10/);
    expect(mockedBoosters).toHaveBeenCalledTimes(2);
  });

  it('keeps the packs on screen when a refill read fails, and asks again', async () => {
    mockedBoosters
      .mockResolvedValueOnce(stock(8, 2000))
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockResolvedValue(stock(9, 600_000));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(mockedBoosters).toHaveBeenCalledTimes(2);
    expect(stageText()).toMatch(/8\s*\/\s*10/);
    expect(screen.queryByText(/couldn.t check your packs/i)).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(16_000);
    });
    expect(mockedBoosters).toHaveBeenCalledTimes(3);
    expect(stageText()).toMatch(/9\s*\/\s*10/);
  });

  it('says so when the packs were never read, or the player is signed out', async () => {
    mockedBoosters.mockRejectedValueOnce(new Error('Failed to fetch'));
    const { unmount } = render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(screen.getByText(/couldn.t check your packs/i)).toBeTruthy();
    unmount();

    mockedBoosters
      .mockResolvedValueOnce(stock(8, 2000))
      .mockRejectedValue(new ApiError(401, 'Sign in first.', null));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText(/couldn.t check your packs/i)).toBeTruthy();
  });

  it('never polls at the cap', async () => {
    mockedBoosters.mockResolvedValue(stock(10, 0));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(stageText()).toMatch(/10\s*\/\s*10/);
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(mockedBoosters).toHaveBeenCalledTimes(1);
  });
});

describe('StandardBoostersPanel minimalist layout', () => {
  it('shows only the compact counter box, with no Open button (the pack itself opens)', async () => {
    mockedBoosters.mockResolvedValue(stock(9, 596_000));
    render(<StandardBoostersPanel />);
    await act(async () => {});

    const stage = screen.getByRole('region', { name: /standard booster/i });
    expect(within(stage).queryByRole('button', { name: /^open$/i })).toBeNull();

    // Compact status box: stock counter plus the live countdown, nothing else.
    expect(screen.getByText(/packs available/i)).toBeTruthy();
    expect(screen.getByText(/next in/i)).toBeTruthy();
    expect(screen.getByText('9:56')).toBeTruthy();

    // No heavy surrounding copy: the verbose stockpile summary is gone.
    expect(stage.textContent).not.toMatch(/stockpiled/i);
    expect(stage.textContent).not.toMatch(/rare-or-better/i);
    expect(stage.textContent).not.toMatch(/one every/i);
    // House style: no em/en dashes anywhere in player-facing copy.
    expect(stage.textContent).not.toMatch(/[—–]/);
  });
});

describe('StandardBoostersPanel exhausted state', () => {
  it('badges 0/10 with the refill countdown', async () => {
    mockedBoosters.mockResolvedValue(stock(0, 510_000));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(screen.getByText(/packs available/i)).toBeTruthy();
    expect(screen.getByText(/next in/i)).toBeTruthy();
    expect(screen.getByText('8:30')).toBeTruthy();
  });

  it('offers the restock only at 0 packs, with the exact price and no approximation', async () => {
    mockedBoosters.mockResolvedValue(stock(4, 300_000));
    const { unmount } = render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /restock 10 packs/i })).toBeNull();
    unmount();
    mockedBoosters.mockResolvedValue(stock(0, 300_000));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    const cta = screen.getByRole('button', { name: /restock 10 packs/i });
    expect(cta.textContent).toContain('$1.99 USD');
    expect(stageText()).not.toContain('≈');
    // House style: no em/en dashes anywhere in player-facing copy.
    expect(stageText()).not.toMatch(/[—–]/);
  });

  it('shows the PRO card with its perks and a price, and subscribes through checkout', async () => {
    mockedBoosters.mockResolvedValue(stock(0, 510_000, 10));
    mockedCheckout.mockResolvedValue({ sessionId: 's-1', url: null });
    render(<StandardBoostersPanel />);
    await act(async () => {});
    const card = screen.getByRole('region', { name: /wikidecks pro/i });
    expect(card.textContent).toContain('every 3 minutes instead of 10');
    expect(card.textContent).toContain('$7.99 USD per month');
    expect(card.textContent).not.toContain('≈');
    fireEvent.click(within(card).getByRole('button', { name: /subscribe to pro/i }));
    await act(async () => {});
    expect(mockedCheckout).toHaveBeenCalledWith('pro', undefined, undefined, {
      currency: 'USD',
      expectedMinor: 799,
    });
  });

  it('shows the PRO card only at 0 packs', async () => {
    mockedBoosters.mockResolvedValue(stock(4, 300_000, 10));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(screen.queryByRole('region', { name: /wikidecks pro/i })).toBeNull();
  });

  it('hides the PRO card for PRO members', async () => {
    mockedBoosters.mockResolvedValue(stock(0, 170_000, 3));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(screen.queryByRole('region', { name: /wikidecks pro/i })).toBeNull();
    expect(screen.getByRole('button', { name: /restock 10 packs/i })).toBeTruthy();
  });

  it('starts a 10-pack Stripe recharge from the CTA', async () => {
    mockedBoosters.mockResolvedValue(stock(0, 510_000));
    mockedCheckout.mockResolvedValue({ sessionId: 's-1', url: null });
    render(<StandardBoostersPanel />);
    await act(async () => {});
    const cta = screen.getByRole('button', { name: /restock 10 packs/i });
    expect(cta.textContent).toContain('$1.99');
    fireEvent.click(cta);
    await act(async () => {});
    expect(mockedCheckout).toHaveBeenCalledWith('packs', undefined, undefined, {
      currency: 'USD',
      expectedMinor: 199,
    });
  });
});
