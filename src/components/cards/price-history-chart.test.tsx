// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { niceCeiling, PriceHistoryChart } from './price-history-chart';

afterEach(cleanup);

const now = Date.UTC(2026, 11, 11, 12);
const daysAgo = (n: number) => new Date(now - n * 86_400_000).toISOString();

describe('niceCeiling', () => {
  it.each([
    [0, 1],
    [7, 8],
    [1200, 1500],
    [2000, 2000],
    [4100, 5000],
    [12_500, 15_000],
  ])('%i -> %i', (value, expected) => expect(niceCeiling(value)).toBe(expected));
});

describe('PriceHistoryChart', () => {
  const points = [
    { price: 900, soldAt: daysAgo(20) },
    { price: 1500, soldAt: daysAgo(2) },
    { price: 1200, soldAt: daysAgo(9) },
  ];

  it('plots one focusable dot per sale with clean axis ticks and the average', () => {
    const { container } = render(
      <PriceHistoryChart points={points} average={1200} windowDays={30} now={now} />,
    );
    const dots = screen.getAllByRole('button');
    expect(dots.map((dot) => dot.getAttribute('aria-label'))).toEqual([
      '900 WikiCoins on Nov 21',
      '1,200 WikiCoins on Dec 2',
      '1,500 WikiCoins on Dec 9',
    ]);
    const labels = [...container.querySelectorAll('text')].map((t) => t.textContent);
    expect(labels).toEqual(expect.arrayContaining(['0', '1,000', '2,000', 'Today', 'avg 1,200']));
    // The smooth line plus the area under it.
    expect(container.querySelectorAll('path')).toHaveLength(2);
  });

  it('shows the price and date of a focused sale', () => {
    render(<PriceHistoryChart points={points} average={1200} windowDays={30} now={now} />);
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(screen.getByRole('button', { name: /1,500/ }));
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toContain('1,500 WikiCoins');
    expect(tip.textContent).toContain('Dec 9');
    fireEvent.blur(screen.getByRole('button', { name: /1,500/ }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('draws a single sale as a dot without a line', () => {
    const { container } = render(
      <PriceHistoryChart points={[points[0]!]} average={900} windowDays={30} now={now} />,
    );
    expect(container.querySelectorAll('path')).toHaveLength(0);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
