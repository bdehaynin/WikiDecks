// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useBackScroll, useKeptPlace } from './use-kept-place';

function List({ rows }: { rows: string }) {
  const { kept, keep } = useKeptPlace<string>('list');
  useEffect(() => keep(kept ?? rows));
  return <p>{kept ? `kept ${kept}` : 'fresh'}</p>;
}

beforeEach(() => {
  window.history.pushState({ router: 'data' }, '', '/list');
  window.scrollTo = vi.fn() as typeof window.scrollTo;
});
afterEach(cleanup);

it('brings the list and its scroll position back on the entry it was left from', () => {
  const { unmount } = render(<List rows="page 3" />);
  Object.defineProperty(window, 'scrollY', { value: 1200, configurable: true });
  window.dispatchEvent(new Event('scroll'));
  unmount();
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  expect(window.history.state).toMatchObject({ router: 'data' });

  render(<List rows="page 1" />);
  expect(screen.getByText('kept page 3')).toBeTruthy();
  expect(window.scrollTo).toHaveBeenCalledWith(0, 1200);
});

it('starts afresh on a new visit to the same page', () => {
  render(<List rows="page 3" />).unmount();
  window.history.pushState(null, '', '/list');
  render(<List rows="page 1" />);
  expect(screen.getByText('fresh')).toBeTruthy();
  expect(window.scrollTo).not.toHaveBeenCalled();
});

describe('a page that fills after it opens', () => {
  function Page({ path }: { path: string }) {
    useBackScroll(path);
    return null;
  }
  const put = (target: object, key: string, value: number) =>
    Object.defineProperty(target, key, { value, configurable: true });
  const frames = async (count: number) => {
    for (let i = 0; i < count; i += 1) await new Promise(requestAnimationFrame);
  };
  /** Leaves the first page at 1200 and comes back to it. */
  const comeBack = () => {
    const first: unknown = window.history.state;
    const view = render(<Page path="/friends" />);
    const marked: unknown = window.history.state;
    put(window, 'scrollY', 1200);
    window.dispatchEvent(new Event('scroll'));
    window.history.pushState(first, '', '/battle');
    view.rerender(<Page path="/battle" />);
    expect(window.scrollTo).not.toHaveBeenCalled();
    put(window, 'scrollY', 0);
    window.history.replaceState(marked, '', '/friends');
    put(document.documentElement, 'scrollHeight', window.innerHeight + 100);
    view.rerender(<Page path="/friends" />);
  };
  afterEach(() => {
    put(window, 'scrollY', 0);
    put(document.documentElement, 'scrollHeight', 0);
  });

  it('goes back down as the page grows', async () => {
    comeBack();
    await frames(5);
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 100);
    put(document.documentElement, 'scrollHeight', 5000);
    await frames(3);
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 1200);
  });

  it('leaves the page to a player who scrolls first', async () => {
    comeBack();
    window.dispatchEvent(new Event('wheel'));
    put(document.documentElement, 'scrollHeight', 5000);
    await frames(5);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});
