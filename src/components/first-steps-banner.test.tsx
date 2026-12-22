// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FirstStepsPanel } from './first-steps-banner';
import { buildFirstStepsView } from '@/lib/first-steps';

const mocks = vi.hoisted(() => ({
  claimFirstStep: vi.fn(),
  dismissFirstSteps: vi.fn(),
  notify: vi.fn(),
  setCoins: vi.fn(),
}));

vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated' }) }));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('@/lib/api-client', () => ({
  claimFirstStep: mocks.claimFirstStep,
  dismissFirstSteps: mocks.dismissFirstSteps,
  errorMessage: (_cause: unknown, fallback: string) => fallback,
  getFirstSteps: vi.fn(),
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ setCoins: mocks.setCoins }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));

const now = new Date('2026-12-16T03:00:00Z');
const view = buildFirstStepsView({
  progress: { open_pack: true, favorite_card: false, join_guild: false, win_battle: false },
  claimed: [],
  dismissed: false,
  createdAt: new Date('2026-12-10T00:00:00Z'),
  now,
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('FirstStepsPanel', () => {
  it('shows progress and opens the checklist with links', () => {
    render(<FirstStepsPanel view={view} onChange={vi.fn()} />);
    expect(screen.getByText('First steps · 1 of 4')).toBeTruthy();
    expect(screen.getByText('1 reward ready to collect')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByRole('link', { name: /guild/i }).getAttribute('href')).toBe('/guilds');
  });

  it('collects a reward and updates coins', async () => {
    const next = {
      ...view,
      steps: view.steps.map((s, i) => (i === 0 ? { ...s, claimed: true } : s)),
    };
    mocks.claimFirstStep.mockResolvedValue({ ok: true, reward: 25, coins: 125, view: next });
    const onChange = vi.fn();
    render(<FirstStepsPanel view={view} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    fireEvent.click(screen.getByRole('button', { name: /collect 25/i }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(next));
    expect(mocks.claimFirstStep).toHaveBeenCalledWith('open_pack');
    expect(mocks.setCoins).toHaveBeenCalledWith(125);
    expect(mocks.notify).toHaveBeenCalledWith('+25 WikiCoins', 'success');
  });

  it('hides the checklist', async () => {
    mocks.dismissFirstSteps.mockResolvedValue({ ok: true });
    const onChange = vi.fn();
    render(<FirstStepsPanel view={view} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    fireEvent.click(screen.getByRole('button', { name: /hide/i }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
  });
});
