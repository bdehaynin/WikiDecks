// @vitest-environment jsdom
/**
 * components/pack-carousel.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for booster carousel navigation: order, wrap-around in
 * both directions, direct jumps and the position readout.
 */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';

import {
  buildPackShowcaseSelections,
  PackCarousel,
  PackStageArt,
  packOffset,
  type PackShowcaseSelection,
} from './pack-carousel';
import { CORE_THEMED_PACKS } from '@/lib/packs/themed';
import { getMonthlyEditions } from '@/lib/packs/monthly';
import { activeRotation, toThemedPack } from '@/lib/packs/rotation';
import { PRO_PACK_ART, STANDARD_PACK_ART, themedPackArt } from '@/lib/packs/pack-art';

const ITEMS = [
  { id: 'free', name: 'Free Booster', meta: '5 cards' },
  { id: 'pack:starter', name: 'Starter Folio', meta: '5 cards' },
  { id: 'pack:frontier', name: 'Frontier Pack', meta: '5 cards' },
];

function renderCarousel(index: number, onIndex = vi.fn()) {
  render(<PackCarousel items={ITEMS} index={index} onIndex={onIndex} />);
  return onIndex;
}

afterEach(() => {
  cleanup();
});

describe('PackCarousel', () => {
  it('lists boosters in order with the active one checked', () => {
    renderCarousel(0);
    const options = screen.getAllByRole('radio');
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining('Free Booster'),
      expect.stringContaining('Starter Folio'),
      expect.stringContaining('Frontier Pack'),
    ]);
    expect(options[0]?.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByLabelText('Booster 1 of 3')).toBeTruthy();
  });

  it('shows only the centered pack caption, so side captions cannot overlap it', () => {
    renderCarousel(0);
    const radio = (name: string) => screen.getByRole('radio', { name: new RegExp(name) });
    const label = (name: string, text: string) => within(radio(name)).getAllByText(text).at(-1)!;

    expect(label('Free Booster', 'Free Booster').className).not.toMatch(/invisible/);
    expect(label('Starter Folio', 'Starter Folio').className).toMatch(/invisible/);
    expect(label('Frontier Pack', 'Frontier Pack').className).toMatch(/invisible/);
    expect(
      ['Free Booster', 'Starter Folio', 'Frontier Pack'].map((name) =>
        /invisible/.test(label(name, '5 cards').className),
      ),
    ).toEqual([false, true, true]);
  });

  it('steps forward and wraps past the last booster', () => {
    const onIndex = renderCarousel(2);
    fireEvent.click(screen.getByRole('button', { name: /next booster/i }));
    expect(onIndex).toHaveBeenCalledWith(0);
  });

  it('steps back and wraps before the first booster', () => {
    const onIndex = renderCarousel(0);
    fireEvent.click(screen.getByRole('button', { name: /previous booster/i }));
    expect(onIndex).toHaveBeenCalledWith(2);
  });

  it('jumps directly to a picked booster', () => {
    const onIndex = renderCarousel(0);
    fireEvent.click(screen.getByRole('radio', { name: /starter folio/i }));
    expect(onIndex).toHaveBeenCalledWith(1);
  });

  it('opens the currently centered booster when it is clicked again', () => {
    const onOpen = vi.fn();
    render(<PackCarousel items={ITEMS} index={1} onIndex={vi.fn()} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('radio', { name: /starter folio/i }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('lets a cover tap be handled instead of opening the pack', () => {
    const onOpen = vi.fn();
    const onIndex = vi.fn();
    const onCoverTap = vi.fn(() => true);
    render(
      <PackCarousel
        items={ITEMS}
        index={0}
        onIndex={onIndex}
        onOpen={onOpen}
        onCoverTap={onCoverTap}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: /free booster/i }));
    expect(onCoverTap).toHaveBeenCalledWith(ITEMS[0]);
    expect(onOpen).not.toHaveBeenCalled();
    // A side cover is still brought to the center.
    fireEvent.click(screen.getByRole('radio', { name: /starter folio/i }));
    expect(onIndex).toHaveBeenCalledWith(1);
  });

  it('points the first-visit guide at the centered Standard Booster itself', () => {
    renderCarousel(0);
    expect(
      screen.getByRole('radio', { name: /free booster/i }).getAttribute('data-guide-target'),
    ).toBe('open-pack');
    expect(
      screen.getByRole('radio', { name: /starter folio/i }).getAttribute('data-guide-target'),
    ).toBeNull();
  });

  it('moves between pack types with the keyboard arrow keys', () => {
    const onIndex = renderCarousel(0);
    fireEvent.keyDown(screen.getByRole('radio', { name: /free booster/i }), {
      key: 'ArrowRight',
    });
    expect(onIndex).toHaveBeenCalledWith(1);
  });

  it('renders an empty strip without boosters', () => {
    const { container } = render(<PackCarousel items={[]} index={0} onIndex={() => {}} />);
    expect(container.firstChild).not.toBeNull();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
  });

  it('keeps every booster selectable in the swipeable carousel', () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({
      id: `pack-${i}`,
      name: `Pack ${i + 1}`,
      meta: '5 cards',
    }));
    render(<PackCarousel items={ten} index={0} onIndex={() => {}} />);
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByRole('radio', { name: /pack 10/i })).toBeTruthy();
    expect(screen.getByLabelText('Booster 1 of 10')).toBeTruthy();
    expect(screen.queryByText('1 / 10')).toBeNull();
    expect(
      screen.getByRole('radio', { name: /pack 1, 5 cards/i }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('keeps the selected pack centered through repeated last-to-first cycles', () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({
      id: `pack-${i}`,
      name: `Pack ${i + 1}`,
      meta: '5 cards',
    }));
    function Controlled() {
      const [index, setIndex] = useState(9);
      return <PackCarousel items={ten} index={index} onIndex={setIndex} />;
    }
    render(<Controlled />);
    for (let step = 0; step < 21; step += 1) {
      const selected = screen
        .getAllByRole('radio')
        .find((el) => el.getAttribute('aria-checked') === 'true')!;
      expect(selected.textContent).toContain(`Pack ${((9 + step) % 10) + 1}`);
      expect(selected.style.transform).toContain('-50% + 0%');
      fireEvent.click(screen.getByRole('button', { name: /next booster/i }));
    }
    expect(packOffset(0, 9, 10)).toBe(1);
    expect(packOffset(9, 0, 10)).toBe(-1);
  });

  it('supports horizontal swipes without relying on scroll-position feedback', () => {
    const onIndex = renderCarousel(0);
    const stage = screen.getByRole('radiogroup');
    fireEvent.touchStart(stage, { touches: [{ clientX: 180, clientY: 100 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 80, clientY: 105 }] });
    expect(onIndex).toHaveBeenCalledWith(1);
    onIndex.mockClear();
    fireEvent.touchStart(stage, { touches: [{ clientX: 80, clientY: 100 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 90, clientY: 220 }] });
    expect(onIndex).not.toHaveBeenCalled();
  });
});

describe('pack showcase selections', () => {
  it('starts on Standard, then the featured theme, the other themes, and ends on PRO', () => {
    const themes = [
      { ...CORE_THEMED_PACKS[0]!, featured: false },
      { ...CORE_THEMED_PACKS[1]!, featured: true },
    ];
    const selections = buildPackShowcaseSelections(themes);

    expect(selections.map((item) => item.id)).toEqual([
      'free',
      `theme:${CORE_THEMED_PACKS[1]!.slug}`,
      `theme:${CORE_THEMED_PACKS[0]!.slug}`,
      'pro',
    ]);
    // The strip is circular: PRO sits just left of the default Standard Booster.
    expect(selections.at(-1)?.id).toBe('pro');
    expect(selections.some((item) => item.id.startsWith('pack:'))).toBe(false);
  });

  it('gives the Standard Booster, the weekly themes and PRO their 3D pack art', () => {
    const rotating = activeRotation(new Date('2026-12-20T12:00:00Z')).map(toThemedPack);
    const selections = buildPackShowcaseSelections([...rotating, CORE_THEMED_PACKS[0]!]);
    const artOf = (item: PackShowcaseSelection | undefined) =>
      item && 'art' in item ? item.art : undefined;
    const bySlug = (slug: string) => artOf(selections.find((item) => item.id === `theme:${slug}`));

    expect(artOf(selections[0])).toEqual(STANDARD_PACK_ART);
    expect(artOf(selections.at(-1))).toEqual(PRO_PACK_ART);
    for (const pack of rotating) {
      expect(bySlug(pack.slug)).toEqual(themedPackArt(pack.slug, pack.featured === true));
    }
    // A retired theme has no art and keeps the flat cover.
    expect(bySlug(CORE_THEMED_PACKS[0]!.slug)).toBeUndefined();
  });

  it('groups the monthly editions under one cover before PRO, newest picked first', () => {
    const editions = getMonthlyEditions(new Date('2026-12-17T00:00:00Z'));
    const selections = buildPackShowcaseSelections(CORE_THEMED_PACKS, editions);
    const monthly = selections.at(-2);

    expect(selections).toHaveLength(CORE_THEMED_PACKS.length + 3);
    expect(monthly?.id).toBe('monthly');
    expect(monthly?.name).toBe('November 2026 Booster');
    expect(monthly?.meta).toBe('5 cards · 100 WikiCoins');
    expect(monthly?.kind === 'monthly' && monthly.editions.map((item) => item.month)).toEqual([
      '2026-11',
      '2026-10',
      '2026-09',
    ]);

    const picked = buildPackShowcaseSelections(CORE_THEMED_PACKS, editions, '2026-09').at(-2);
    expect(picked?.name).toBe('September 2026 Booster');
    expect(picked?.kind === 'monthly' && picked.month).toBe('2026-09');
  });

  it('shows the month on a monthly edition cover', () => {
    render(
      <PackCarousel
        items={[
          {
            id: 'monthly:2026-11',
            name: 'November 2026 Booster',
            meta: '5 cards',
            month: '2026-11',
          },
        ]}
        index={0}
        onIndex={vi.fn()}
      />,
    );
    expect(screen.getByText('NOV')).toBeTruthy();
    expect(screen.getByText('MONTHLY EDITION')).toBeTruthy();
  });
});

describe('PackStageArt', () => {
  it('names the pack above the graphic with its card-count tag', () => {
    render(<PackStageArt title="Frontier Pack" subtitle="5 cards · 750 WikiCoins" />);
    expect(screen.getByText('Frontier Pack')).toBeTruthy();
    expect(screen.getByText('5 cards · 750 WikiCoins')).toBeTruthy();
  });

  it('hides the caption only when asked', () => {
    render(<PackStageArt title="Standard Booster" hideCaption />);
    expect(screen.queryByText('Standard Booster')).toBeNull();
  });
});
