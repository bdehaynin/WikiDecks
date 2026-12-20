// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimOrigin, flyCoins } from './coin-flight';

function box(element: HTMLElement, left: number, top: number) {
  element.getBoundingClientRect = () =>
    ({ left, top, width: 40, height: 20, right: left + 40, bottom: top + 20 }) as DOMRect;
}

function motion(reduce: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: reduce }) as typeof window.matchMedia;
}

afterEach(() => {
  document.body.innerHTML = '';
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  vi.restoreAllMocks();
});

describe('coin flight', () => {
  it('finds the visible claim button it starts from', () => {
    const hidden = document.createElement('button');
    hidden.setAttribute('data-claim-origin', 'all');
    const shown = document.createElement('button');
    shown.setAttribute('data-claim-origin', 'all');
    box(shown, 10, 20);
    document.body.append(hidden, shown);

    expect(claimOrigin('all')?.left).toBe(10);
    expect(claimOrigin('quest:bonus')).toBeNull();
  });

  it('sends coins to the balance and cleans them up', () => {
    motion(false);
    const balance = document.createElement('button');
    balance.setAttribute('data-coin-balance', '');
    box(balance, 300, 10);
    const flights: { onfinish: (() => void) | null }[] = [];
    const animate = vi.fn(() => {
      const flight = { onfinish: null, oncancel: null };
      flights.push(flight);
      return flight;
    });
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate'];
    document.body.append(balance);

    flyCoins({ left: 10, top: 400, width: 40, height: 20 } as DOMRect);

    const coins = document.querySelectorAll('span[aria-hidden="true"]');
    expect(coins.length).toBeGreaterThan(0);
    for (const flight of flights) flight.onfinish?.();
    expect(document.querySelectorAll('span[aria-hidden="true"]')).toHaveLength(0);
  });

  it('stays still for players who ask for reduced motion', () => {
    motion(true);
    const balance = document.createElement('button');
    balance.setAttribute('data-coin-balance', '');
    box(balance, 300, 10);
    const animate = vi.fn();
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate'];
    document.body.append(balance);

    flyCoins({ left: 10, top: 400, width: 40, height: 20 } as DOMRect);

    expect(animate).not.toHaveBeenCalled();
    expect(document.querySelectorAll('span[aria-hidden="true"]')).toHaveLength(0);
  });
});
