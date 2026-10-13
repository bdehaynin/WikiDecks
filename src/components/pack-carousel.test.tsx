// @vitest-environment jsdom
/**
 * components/pack-carousel.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for booster carousel navigation: order, wrap-around in
 * both directions, direct jumps and the position readout.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PackCarousel, PackStageArt } from './pack-carousel';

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
    expect(screen.getAllByRole('radio')).toHaveLength(10);
    expect(screen.getByRole('radio', { name: /pack 10/i })).toBeTruthy();
    expect(screen.getByLabelText('Booster 1 of 10')).toBeTruthy();
    expect(screen.getByRole('radiogroup').className).toMatch(/overflow-x-auto/);
  });

  it('lays chips out as a swipe strip with desktop-only arrows', () => {
    renderCarousel(0);
    const strip = screen.getByRole('radiogroup');
    expect(strip.className).toMatch(/snap-x/);
    expect(strip.className).toMatch(/overflow-x-auto/);
    const chips = screen.getAllByRole('radio');
    for (const chip of chips) expect(chip.className).toMatch(/snap-center/);
    // Touch users swipe; arrows are a desktop affordance.
    expect(screen.getByRole('button', { name: /previous booster/i }).className).toMatch(/md:block/);
    expect(screen.getByRole('button', { name: /next booster/i }).className).toMatch(/md:block/);
  });
});

describe('PackStageArt', () => {
  it('names the pack above the graphic with its card-count tag', () => {
    render(<PackStageArt title="Frontier Pack" subtitle="5 cards · 750 wikicoins" />);
    expect(screen.getByText('Frontier Pack')).toBeTruthy();
    expect(screen.getByText('5 cards · 750 wikicoins')).toBeTruthy();
  });

  it('hides the caption only when asked', () => {
    render(<PackStageArt title="Standard Booster" hideCaption />);
    expect(screen.queryByText('Standard Booster')).toBeNull();
  });
});
