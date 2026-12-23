// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useKeptPlace } from './use-kept-place';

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
