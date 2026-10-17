// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { STANDARD_BOOSTER_DEFINITION } from '@/lib/packs';
import { PackOddsModal, type OddsTable } from './pack-odds-modal';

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
    note: null,
    rows: rows(90),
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
    expect(within(odds).getByRole('combobox')).toHaveProperty(
      'value',
      STANDARD_BOOSTER_DEFINITION.id,
    );
    expect(within(odds).getByText('90.0%')).toBeTruthy();
    expect(within(odds).queryByRole('note')).toBeNull();
    fireEvent.change(within(odds).getByRole('combobox'), { target: { value: 'pack-x' } });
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
