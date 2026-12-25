// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MarketInsights, relativeDay, weeklyChange } from './market-insights';

afterEach(cleanup);

const now = Date.UTC(2026, 11, 17, 12);
const daysAgo = (n: number) => new Date(now - n * 86_400_000).toISOString();
const point = (price: number, days: number) => ({
  price,
  soldAt: daysAgo(days),
  title: 'Ada',
  wikiTitle: 'Ada',
  rarity: 'RARE',
});

describe('weeklyChange', () => {
  it('compares this week with last week', () => {
    expect(weeklyChange([point(110, 1), point(100, 9)], now)).toBeCloseTo(10);
    expect(weeklyChange([point(80, 2), point(100, 10)], now)).toBeCloseTo(-20);
  });

  it('needs a sale in both weeks', () => {
    expect(weeklyChange([point(110, 1), point(100, 2)], now)).toBeNull();
    expect(weeklyChange([point(100, 20)], now)).toBeNull();
  });
});

describe('MarketInsights', () => {
  const points = [1, 2, 3, 4, 5, 9, 12].map((days, i) => point(100 + i * 10, days));
  const history = {
    cardId: 'card-1',
    windowDays: 30,
    stats: { count: 7, avgSold: 130, minSold: 100, maxSold: 160 },
    points,
  };

  it('shows the headline, tiles, trend and the five latest sales', () => {
    render(<MarketInsights history={history} now={now} />);
    expect(screen.getByText(/average sale · 30 days/i)).toBeDefined();
    expect(screen.getByText(/this week/).textContent).toMatch(/^[+−]\d+\.\d% this week$|Flat/);
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: /show all 7 sales/i }));
    expect(screen.getAllByRole('listitem')).toHaveLength(7);
  });
});

describe('relativeDay', () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour);
  it('counts calendar days, not 24-hour spans', () => {
    const now = at(24, 9).getTime();
    expect(relativeDay(at(24, 1).toISOString(), now)).toBe('Today');
    expect(relativeDay(at(23, 22).toISOString(), now)).toBe('Yesterday');
    expect(relativeDay(at(22, 1).toISOString(), now)).toBe('2 days ago');
  });
});
