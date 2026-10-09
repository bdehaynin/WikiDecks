// @vitest-environment jsdom
/**
 * components/standard-boosters-panel.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the stockpile countdown: it ticks every second from
 * the server stamp, and crossing a refill boundary re-reads the stockpile
 * (the server accrues and resets — the client never invents packs).
 */

import { act, cleanup, render, screen } from '@testing-library/react';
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
}));

import { getBoosters } from '@/lib/api-client';

const mockedBoosters = vi.mocked(getBoosters);

const T0 = new Date('2026-01-01T00:00:00.000Z').getTime();

function stock(boosters: number, nextRefillInMs: number) {
  return {
    boosters,
    cap: 10,
    refillMinutes: 10,
    nextRefillAt: new Date(T0 + nextRefillInMs).toISOString(),
  };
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
    expect(screen.getByText(/9\/10/)).toBeTruthy();
    expect(screen.getByText(/next in 1m 05s/)).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText(/next in 1m 01s/)).toBeTruthy();
  });

  it('re-reads the stockpile when the refill boundary passes', async () => {
    mockedBoosters.mockResolvedValueOnce(stock(9, 2000)).mockResolvedValue(stock(10, 600_000));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(screen.getByText(/9\/10/)).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByText(/10\/10/)).toBeTruthy();
    expect(mockedBoosters).toHaveBeenCalledTimes(2);
  });

  it('never polls at the cap', async () => {
    mockedBoosters.mockResolvedValue(stock(10, 0));
    render(<StandardBoostersPanel />);
    await act(async () => {});
    expect(screen.getByText(/10\/10/)).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(mockedBoosters).toHaveBeenCalledTimes(1);
  });
});
