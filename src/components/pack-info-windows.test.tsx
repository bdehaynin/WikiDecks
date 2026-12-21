// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { RARITY_TIERS } from '@/lib/scoring';
import { OFFICIAL_DROP_WEIGHTS } from '@/lib/packs';

import { ratesFromWeights } from './pack-info-button';
import {
  MonthlyPackInfoButton,
  ProPackInfoButton,
  StandardPackInfoButton,
} from './pack-info-windows';

afterEach(cleanup);

describe('pack "?" bubble', () => {
  it('opens the Standard Booster window with its odds, and closes it', () => {
    render(<StandardPackInfoButton />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "What's in Standard Booster" }));
    expect(screen.getByRole('dialog', { name: 'Standard Booster' })).toBeTruthy();
    expect(screen.getByText('Chance for each card')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Got it!' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('explains a monthly edition and the PRO pack', () => {
    render(
      <MonthlyPackInfoButton
        edition={{ month: '2026-11', name: 'November 2026', start: '', end: '' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: "What's in November 2026 Booster" }));
    expect(screen.getByText(/articles created in November 2026/)).toBeTruthy();
    cleanup();
    render(<ProPackInfoButton />);
    fireEvent.click(screen.getByRole('button', { name: "What's in PRO pack" }));
    expect(screen.getByText(/once every 24 hours/)).toBeTruthy();
  });

  it('turns drop weights into rates that add up to 100%', () => {
    const rates = ratesFromWeights(OFFICIAL_DROP_WEIGHTS);
    const total = RARITY_TIERS.reduce((sum, tier) => sum + rates[tier], 0);
    expect(total).toBeCloseTo(100, 6);
  });
});
