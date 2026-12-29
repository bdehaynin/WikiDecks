// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const getCatalogue = vi.hoisted(() =>
  vi.fn(async () => ({
    cards: [
      { id: 'a', displayTitle: 'Taylor Swift', rarity: 'LEGENDARY', imageUrl: '/a.jpg' },
      {
        id: 'b',
        displayTitle: 'Hidden',
        rarity: 'LEGENDARY',
        imageUrl: '/b.jpg',
        isSensitive: true,
      },
      { id: 'c', displayTitle: 'No picture', rarity: 'LEGENDARY', imageUrl: null },
    ],
    totalCount: 3,
    countByRarity: { LEGENDARY: 3 },
  })),
);
vi.mock('@/lib/api-client', () => ({ getCatalogue }));

import { OFFICIAL_DROP_WEIGHTS } from '@/lib/packs';
import { RARITY_TIERS } from '@/lib/scoring';

import { PackHelpContent, PackHelpProvider } from './pack-help-context';
import { ratesFromWeights } from './pack-info-button';
import { MonthlyPackHelp, ProPackHelp, StandardPackHelp } from './pack-info-windows';
import { PackOddsModal } from './pack-odds-modal';

afterEach(() => {
  cleanup();
  getCatalogue.mockClear();
});

function Page({ children }: { children?: ReactNode }) {
  return (
    <PackHelpProvider>
      <PackOddsModal />
      {children}
    </PackHelpProvider>
  );
}

const openHelp = () => fireEvent.click(screen.getByRole('button', { name: /how does it work/i }));

describe('PackOddsModal', () => {
  it('explains rarity by monthly views, packs and refills', () => {
    render(<Page />);
    openHelp();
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

  it('tells about the centered Standard Booster and its odds, without sample cards', () => {
    render(
      <Page>
        <StandardPackHelp />
      </Page>,
    );
    openHelp();
    const pack = screen.getByRole('region', { name: 'Standard Booster' });
    expect(within(pack).getByText('Chance for each card')).toBeTruthy();
    expect(within(pack).getByText('71.8%')).toBeTruthy();
    expect(pack.textContent).toMatch(/at least one Uncommon or better/i);
    // It can hold any card, so a few picked ones say nothing about it.
    expect(within(pack).queryByRole('region', { name: 'Legendary cards' })).toBeNull();
    expect(getCatalogue).not.toHaveBeenCalled();
  });

  it('tells about a monthly edition and the PRO pack', () => {
    render(
      <Page>
        <MonthlyPackHelp
          edition={{ month: '2026-11', name: 'November 2026', start: '', end: '' }}
        />
      </Page>,
    );
    openHelp();
    const monthly = screen.getByRole('region', { name: 'November 2026 Booster' });
    expect(monthly.textContent).toMatch(/articles created in November 2026/);
    cleanup();
    render(
      <Page>
        <ProPackHelp />
      </Page>,
    );
    openHelp();
    expect(screen.getByRole('region', { name: 'PRO pack' }).textContent).toMatch(
      /once every 24 hours/,
    );
  });

  it('shows a few Legendary cards of the PRO pack, with a picture and not sensitive', async () => {
    render(
      <Page>
        <ProPackHelp />
      </Page>,
    );
    openHelp();
    const pack = screen.getByRole('region', { name: 'PRO pack' });
    await waitFor(() => expect(within(pack).getByText('Taylor Swift')).toBeTruthy());
    expect(within(pack).getByRole('region', { name: 'Legendary cards' })).toBeTruthy();
    expect(within(pack).queryByText('Hidden')).toBeNull();
    expect(within(pack).queryByText('No picture')).toBeNull();
    expect(getCatalogue).toHaveBeenCalledWith(expect.objectContaining({ rarity: 'LEGENDARY' }));
  });

  it('marks the button when a reward waits inside the centered pack', () => {
    render(
      <Page>
        <PackHelpContent name="Dinosaurs" attention>
          {() => <p>Claim your album reward</p>}
        </PackHelpContent>
      </Page>,
    );
    expect(screen.getByRole('button', { name: /a reward is ready/i })).toBeTruthy();
    expect(screen.queryByText('Claim your album reward')).toBeNull();
    openHelp();
    expect(screen.getByText('Claim your album reward')).toBeTruthy();
  });

  it('closes with Got it', () => {
    render(<Page />);
    openHelp();
    fireEvent.click(screen.getByRole('button', { name: /got it/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('turns drop weights into rates that add up to 100%', () => {
    const rates = ratesFromWeights(OFFICIAL_DROP_WEIGHTS);
    const total = RARITY_TIERS.reduce((sum, tier) => sum + rates[tier], 0);
    expect(total).toBeCloseTo(100, 6);
  });
});
