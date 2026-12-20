// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { STANDARD_BOOSTER_DEFINITION } from '@/lib/packs';
import { PackOddsModal, type OddsTable } from './pack-odds-modal';
import { menuText, pickMenuOption } from './select-menu-testing';

const rows = (common: number) => [
  { tier: 'COMMON', label: 'Common', perCard: common },
  { tier: 'RARE', label: 'Rare', perCard: 100 - common },
];

const TABLES: OddsTable[] = [
  { id: 'pack-x', name: 'Starter Folio', cardCount: 5, note: null, rows: rows(70) },
  {
    id: STANDARD_BOOSTER_DEFINITION.id,
    name: 'Standard Booster',
    cardCount: 5,
    note: 'Every standard booster holds at least one Uncommon or better.',
    rows: [
      { tier: 'COMMON', label: 'Common', perCard: 71.799 },
      { tier: 'PC', label: 'Uncommon', perCard: 18.78 },
      { tier: 'RARE', label: 'Rare', perCard: 6.51 },
      { tier: 'SUPER_RARE', label: 'Super Rare', perCard: 2.41 },
      { tier: 'ULTRA_RARE', label: 'Ultra Rare', perCard: 0.44 },
      { tier: 'LEGENDARY', label: 'Legendary', perCard: 0.061 },
    ],
  },
];

afterEach(cleanup);

describe('PackOddsModal', () => {
  it('explains rarity by monthly views, packs and refills', () => {
    render(<PackOddsModal tables={TABLES} />);
    fireEvent.click(screen.getByRole('button', { name: /how does it work/i }));
    const dialog = screen.getByRole('dialog', { name: /how does it work/i });
    const rarity = within(dialog).getByRole('region', { name: 'Rarity' });
    expect(rarity.textContent).toContain('1,000+ views/month');
    expect(rarity.textContent).toContain('500,000+ views/month');
    expect(rarity.textContent).toContain('< 1,000 views/month');
    const packs = within(dialog).getByRole('region', { name: 'Packs' });
    expect(packs.textContent).toContain('10 packs');
    expect(packs.textContent).toContain('10 minutes');
    expect(packs.textContent).toContain('3 with PRO');
  });

  it('shows the validated Standard odds first, other packs as provisional', () => {
    render(<PackOddsModal tables={TABLES} />);
    fireEvent.click(screen.getByRole('button', { name: /how does it work/i }));
    const odds = screen.getByRole('region', { name: 'Drop odds' });
    expect(within(odds).getByRole('combobox', { name: 'Pack' })).toBeTruthy();
    expect(menuText('Pack')).toBe('Standard Booster');
    expect(within(odds).getByText('71.8%')).toBeTruthy();
    expect(within(odds).getByText('0.44%')).toBeTruthy();
    expect(within(odds).getByText('0.061%')).toBeTruthy();
    expect(odds.textContent).toMatch(/at least one Uncommon or better/i);
    expect(within(odds).queryByRole('note')).toBeNull();
    pickMenuOption('Pack', 'Starter Folio');
    expect(within(odds).getByText('70.0%')).toBeTruthy();
    expect(within(odds).getByRole('note').textContent).toMatch(/provisional/i);
  });

  it('closes with Got it', () => {
    render(<PackOddsModal tables={TABLES} />);
    fireEvent.click(screen.getByRole('button', { name: /how does it work/i }));
    fireEvent.click(screen.getByRole('button', { name: /got it/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
