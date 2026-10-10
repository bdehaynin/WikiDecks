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

vi.mock('./player-provider', () => ({
  usePlayer: () => ({ refresh: vi.fn() }),
}));

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));

vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  getBoosters: vi.fn(),
  openStandardBooster: vi.fn(),
  startCheckout: vi.fn(),
}));

import { getBoosters, startCheckout } from '@/lib/api-client';

const mockedBoosters = vi.mocked(getBoosters);
const mockedCheckout = vi.mocked(startCheckout);

const T0 = new Date('2026-01-01T00:00:00.000Z').getTime();

function stock(boosters: number, nextRefillInMs: number) {
  return {
    boosters,
    cap: 10,
    refillMinutes: 10,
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
    expect(screen.getByText(/prochain dans/i)).toBeTruthy();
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
  it('stacks a clean Ouvrir action above the compact counter box', async () => {
    mockedBoosters.mockResolvedValue(stock(9, 596_000));
    render(<StandardBoostersPanel />);
    await act(async () => {});

    const stage = screen.getByRole('region', { name: /standard booster/i });
    const action = within(stage).getByRole('button', { name: /^ouvrir$/i });
    expect(action).toBeTruthy();

    // Compact status box: stock counter plus the live countdown, nothing else.
    expect(screen.getByText(/paquets disponibles/i)).toBeTruthy();
    expect(screen.getByText(/prochain dans/i)).toBeTruthy();
    expect(screen.getByText('9:56')).toBeTruthy();

    // Vertical stack order: the action sits above the counter box.
    const counter = screen.getByText(/paquets disponibles/i).closest('div');
    expect(counter).toBeTruthy();
    expect(action.compareDocumentPosition(counter!).toString()).toContain(
      String(Node.DOCUMENT_POSITION_FOLLOWING),
    );

    // No heavy surrounding copy: the verbose stockpile summary is gone.
    expect(stage.textContent).not.toMatch(/stockpiled/i);
    expect(stage.textContent).not.toMatch(/rare-or-better/i);
    expect(stage.textContent).not.toMatch(/one every/i);
    // House style: no em/en dashes anywhere in player-facing copy.
    expect(stage.textContent).not.toMatch(/[—–]/);
  });
});

describe('StandardBoostersPanel exhausted state', () => {
  it('badges 0/10 with the refill countdown and replaces the open action', async () => {
    mockedBoosters.mockResolvedValue(stock(0, 510_000));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(screen.getByText(/paquets disponibles/i)).toBeTruthy();
    expect(screen.getByText(/prochain dans/i)).toBeTruthy();
    expect(screen.getByText('8:30')).toBeTruthy();
    // The open action is replaced, not merely dimmed.
    expect(screen.queryByRole('button', { name: /^ouvrir$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /open standard booster/i })).toBeNull();
    // Minimalist stage: no PRO upsell card polluting the empty state.
    expect(screen.queryByText(/WikiDecks PRO/)).toBeNull();
  });

  it('starts a 10-pack Stripe recharge from the CTA', async () => {
    mockedBoosters.mockResolvedValue(stock(0, 510_000));
    mockedCheckout.mockResolvedValue({ sessionId: 's-1', url: null });
    render(<StandardBoostersPanel />);
    await act(async () => {});
    const cta = screen.getByRole('button', { name: /rechargez 10 paquets/i });
    // House style: no em/en dashes anywhere in player-facing copy.
    expect(cta.textContent).not.toMatch(/[—–]/);
    expect(cta.textContent).toContain('$1.99');
    fireEvent.click(cta);
    await act(async () => {});
    expect(mockedCheckout).toHaveBeenCalledWith('packs');
  });
});
