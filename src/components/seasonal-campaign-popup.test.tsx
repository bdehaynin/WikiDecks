// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildFirstStepsView } from '@/lib/first-steps';

import { resetSettledMemory, SeasonalCampaignPopup } from './seasonal-campaign-popup';

const mocks = vi.hoisted(() => ({ getFirstSteps: vi.fn() }));

vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated' }) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/collection' }));
vi.mock('@/lib/api-client', () => ({ getFirstSteps: mocks.getFirstSteps }));
vi.mock('./price-provider', () => ({ usePurchaseLock: () => null }));
vi.mock('./gift-pro-modal', () => ({ GiftProModal: () => null }));

function stepsView(openedPack: boolean, wonBattle = false) {
  return buildFirstStepsView({
    progress: {
      open_pack: openedPack,
      favorite_card: false,
      join_guild: false,
      win_battle: wonBattle,
    },
    claimed: [],
    dismissed: false,
    createdAt: new Date('2026-12-10T00:00:00Z'),
    now: new Date('2026-12-19T00:00:00Z'),
  });
}

async function waitForTimer() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3_000);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-12-19T03:00:00Z'));
  window.localStorage.clear();
  resetSettledMemory();
  mocks.getFirstSteps.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SeasonalCampaignPopup', () => {
  it('waits until a new player has opened a first pack', async () => {
    mocks.getFirstSteps.mockResolvedValue(stepsView(false));
    render(<SeasonalCampaignPopup />);
    await waitForTimer();
    expect(mocks.getFirstSteps).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('waits until a new player has won a first battle', async () => {
    mocks.getFirstSteps.mockResolvedValue(stepsView(true));
    render(<SeasonalCampaignPopup />);
    await waitForTimer();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the offer to a player who knows the game', async () => {
    mocks.getFirstSteps.mockResolvedValue(stepsView(true, true));
    render(<SeasonalCampaignPopup />);
    await waitForTimer();
    expect(screen.getByRole('button', { name: 'Later' })).toBeTruthy();
  });

  it('does not cover a player who is writing', async () => {
    mocks.getFirstSteps.mockResolvedValue(stepsView(true, true));
    render(
      <>
        <input aria-label="Message" />
        <SeasonalCampaignPopup />
      </>,
    );
    screen.getByLabelText('Message').focus();
    await waitForTimer();
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
  });

  it('stays hidden when the check fails', async () => {
    mocks.getFirstSteps.mockRejectedValue(new Error('offline'));
    render(<SeasonalCampaignPopup />);
    await waitForTimer();
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
  });
});
