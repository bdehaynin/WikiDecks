// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LANDING_KEY } from '@/lib/pull-to-refresh';

import { PullToRefresh, canStartPull } from './pull-to-refresh';

function touch(x: number, y: number) {
  return { touches: [{ clientX: x, clientY: y }] };
}

function pull(target: Element, distance: number, release: 'touchEnd' | 'touchCancel' = 'touchEnd') {
  fireEvent.touchStart(target, touch(100, 100));
  fireEvent.touchMove(target, touch(102, 100 + distance / 2));
  fireEvent.touchMove(target, touch(103, 100 + distance));
  fireEvent[release](target, { touches: [] });
}

function phase() {
  return screen.getByTestId('pull-to-refresh').getAttribute('data-phase');
}

beforeEach(() => {
  vi.useFakeTimers();
  window.scrollTo = vi.fn();
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  document.body.style.overflow = '';
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('PullToRefresh', () => {
  it('keeps the page and says why without a connection', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const onRefresh = vi.fn();
    const explained = vi.fn();
    window.addEventListener('wikidecks:offline-action', explained);
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(document.body, 400);
    act(() => void vi.advanceTimersByTime(1000));
    expect(onRefresh).not.toHaveBeenCalled();
    expect(explained).toHaveBeenCalledTimes(1);
    expect(phase()).toBe('idle');
    window.removeEventListener('wikidecks:offline-action', explained);
    online.mockRestore();
  });

  it('reloads once a long pull is let go at the top of the page', () => {
    const onRefresh = vi.fn();
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(document.body, 220);
    expect(phase()).toBe('refreshing');
    expect(screen.getByRole('status').textContent).toBe('Refreshing the page');
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(LANDING_KEY)).not.toBeNull();
  });

  it('springs back without reloading after a short pull', () => {
    const onRefresh = vi.fn();
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(document.body, 50);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(phase()).toBe('idle');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('does nothing when the touch is cancelled', () => {
    const onRefresh = vi.fn();
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(document.body, 220, 'touchCancel');
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('ignores a pull once the page is scrolled down', () => {
    const onRefresh = vi.fn();
    Object.defineProperty(window, 'scrollY', { value: 300, configurable: true });
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(document.body, 220);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('leaves sideways swipes to the page', () => {
    const onRefresh = vi.fn();
    render(<PullToRefresh onRefresh={onRefresh} />);
    fireEvent.touchStart(document.body, touch(100, 100));
    fireEvent.touchMove(document.body, touch(160, 110));
    fireEvent.touchMove(document.body, touch(200, 330));
    fireEvent.touchEnd(document.body, { touches: [] });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('lands the card on the page that a pull reloaded', () => {
    window.sessionStorage.setItem(LANDING_KEY, String(Date.now()));
    render(<PullToRefresh onRefresh={vi.fn()} />);
    expect(phase()).toBe('landing');
    expect(window.sessionStorage.getItem(LANDING_KEY)).toBeNull();
  });

  it('stays hidden on an ordinary page load', () => {
    render(<PullToRefresh onRefresh={vi.fn()} />);
    expect(phase()).toBe('idle');
  });
});

describe('canStartPull', () => {
  it('allows plain page content', () => {
    document.body.innerHTML = '<main><p id="t">Hello</p></main>';
    expect(canStartPull(document.getElementById('t'))).toBe(true);
  });

  it('refuses while a modal locks the page', () => {
    document.body.innerHTML = '<p id="t">Hello</p>';
    document.body.style.overflow = 'hidden';
    expect(canStartPull(document.getElementById('t'))).toBe(false);
  });

  it('refuses dialogs, form fields and opted-out areas', () => {
    document.body.innerHTML = `
      <div role="dialog"><p id="a">In a dialog</p></div>
      <input id="b" />
      <div data-no-pull-refresh><p id="c">Opted out</p></div>`;
    for (const id of ['a', 'b', 'c']) {
      expect(canStartPull(document.getElementById(id))).toBe(false);
    }
  });

  it('refuses elements that handle their own drags', () => {
    document.body.innerHTML = '<div style="touch-action: none"><p id="t">Booster</p></div>';
    expect(canStartPull(document.getElementById('t'))).toBe(false);
  });
});
